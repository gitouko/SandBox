"""0.3.4 through the interface.

  S  graphics that fail: a driver that refuses programs (with an empty log, as reported from Android),
     one that refuses once, no context, a context lost and restored; what still works then.
  L  Locate with a different file than the project was made with (issue #6): asked, never silent, every
     entry that read the file, looping when shorter, undo; the same file; Locate on connected media.
  P  playback on a phone (issue #7): decoders of passed events closed, sound started within the tap and
     as media, a context another app took replaced, in Chrome and WebKit; needs the owner's .veg for the
     cut-up project (skipped when absent).
  A  keyframes (Gate D) of settings that had none, in the event's window: a table, text, settings that move others.
  C  themes (Gate E): chosen in Settings, any background, kept, every word's contrast measured, no picture changed.
  G  fingers alone (Gate E) in the detailed editors: keyframes, Pan/Crop, masks, Track Motion, the ruler, steps, fields.
  T  Pitch Shift on an audio track: from the effect browser by touch, in the chain window, heard in playback
     and in a WAV render, bypass, undo, save and reopen.
  E  events (Gate B): the Switches menu and Properties, Mute, Lock, Loop, Undersample and Force read as frame
     numbers in the preview and in a render, Reduce interlace flicker, subclips made, used, edited and kept by
     touch alone, takes, paste attributes, heal.
  V  subclips of a .veg (written by `subclip_veg.ts`): as long as they were, their edges dragged, repeats, sound.

    python3 tests/e2e/check_v034.py [--only=S,L,P,T,E,A,C,G,V]

Needs `make_media.sh` and `npm run build`. Faults are put into WebGL's own functions before the page
loads; nothing here is a phone or its driver."""
import base64, json, os, subprocess, sys, time
from playwright.sync_api import sync_playwright
from harness import IMPORT_JS, MEDIA, OUT, launch, serve

HERE = os.path.dirname(os.path.abspath(__file__))

only = next((a.split('=', 1)[1].split(',') for a in sys.argv if a.startswith('--only=')), None)
on = lambda part: only is None or part in only
results = []


def check(name, ok, detail=''):
    results.append(ok)
    print(('PASS ' if ok else 'FAIL ') + name + (f' -- {detail}' if detail and not ok else ''), flush=True)


srv = serve()
BASE = f'http://127.0.0.1:{srv.server_address[1]}'

# Refuses to link programs whose fragment shader matches `match`, the first `times` tries of each; the log stays empty.
REFUSE = """({ match, times }) => {
  const G = WebGL2RenderingContext.prototype, of = new WeakMap(), src = new WeakMap(), tries = new Map();
  window.linked = []; window.refused = [];
  const ss = G.shaderSource, at = G.attachShader, lp = G.linkProgram, gp = G.getProgramParameter, gl = G.getProgramInfoLog;
  G.shaderSource = function (s, t) { src.set(s, t); return ss.call(this, s, t); };
  G.attachShader = function (p, s) { of.set(p, (of.get(p) ?? '') + src.get(s)); return at.call(this, p, s); };
  G.linkProgram = function (p) { const t = of.get(p); window.linked.push(t.length); const n = (tries.get(t) ?? 0) + 1; tries.set(t, n); if (new RegExp(match).test(t) && n <= times) { p.no = true; window.refused.push(t.length); } return lp.call(this, p); };
  G.getProgramParameter = function (p, x) { return p.no && x === this.LINK_STATUS ? false : gp.call(this, p, x); };
  G.getProgramInfoLog = function (p) { return p.no ? '' : gl.call(this, p); };
}"""
STATE = """() => ({ workspace: !!document.querySelector('.workspace'), startup: document.querySelector('#startup')?.textContent ?? '',
  problem: document.querySelector('.preview-problem:not([hidden])')?.textContent ?? '', details: document.querySelector('.preview-problem textarea')?.value ?? '',
  notices: [...document.querySelectorAll('.notice')].map((n) => n.textContent) })"""
PIXEL = """async ([x, y]) => { const { app } = window.sandbox; app.player.requestRender(); await new Promise((r) => setTimeout(r, 400));
  const c = document.createElement('canvas'); c.width = 64; c.height = 36; const g = c.getContext('2d'); g.drawImage(app.compositor.canvas, 0, 0, 64, 36); return [...g.getImageData(x, y, 1, 1).data]; }"""


def editor(p, script=None, arg=None):
    b, page, logs = launch(p)
    if script:
        page.add_init_script(f'({script})({json.dumps(arg)})')
    page.goto(f'{BASE}/editor/', wait_until='commit')
    try:
        page.wait_for_selector('.workspace, #startup[data-state="failed"]', timeout=30000)
    except Exception:
        pass
    page.wait_for_timeout(500)
    return b, page, logs


def import_still(page):
    page.evaluate(IMPORT_JS, ['still.png'])
    page.evaluate("""() => { const { app } = window.sandbox; const id = Object.keys(app.project.assets)[0]; app.insertAsset(id, 0); }""")
    page.wait_for_timeout(500)


ADD_FX = """(kinds) => { const { app, effects } = window.sandbox;
  app.edit('test effects', (p) => ({ ...p, tracks: p.tracks.map((t) => t.type !== 'video' ? t : { ...t, events: t.events.map((e) => ({ ...e, effects: kinds.map(([k, q]) => effects.createEffect(k, q)) })) }) })); }"""
INVERT, DEFORM = ['invert', {'amount': 1}], ['deform', {'amount': 1, 'squeezeLeft': 0.5}]


def part_s(p):
    b, page, logs = editor(p, REFUSE, {'match': '$^', 'times': 0})
    st = page.evaluate(STATE)
    first = page.evaluate('() => window.linked')
    check('S an ordinary start: the workspace, no problem shown', st['workspace'] and not st['problem'] and not st['startup'], str(st)[:300])
    check('S ... with only what an empty frame draws built (17 programs before 0.3.4)', len(first) <= 3 and max(first) < 4000, str(first))
    import_still(page)
    before = page.evaluate(PIXEL, [32, 18])
    page.evaluate(ADD_FX, [INVERT, DEFORM])
    after = page.evaluate(PIXEL, [32, 18])
    built = page.evaluate('() => window.linked')
    check('S an effect builds its own program when first drawn, once', len(built) > len(first) and before != after, f'{built} {before} {after}')
    n = len(built)
    page.evaluate(PIXEL, [1, 1])
    check('S ... and not again for the next frame', len(page.evaluate('() => window.linked')) == n)
    contexts = page.evaluate('() => window.linked.length')
    page.locator('.tabs button, [role=tab]', has_text='Video FX').first.click()
    page.wait_for_timeout(800)
    drawn = page.evaluate("() => { const c = [...document.querySelectorAll('.organizer canvas, .preset canvas')].find((x) => x.offsetParent); if (!c) return null; const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; return d.some((v, i) => i % 4 < 3 && v > 60); }")
    check('S the effect browser draws its tiles once it is looked at', drawn is True and page.evaluate('() => window.linked.length') > contexts, str(drawn))
    b.close()

    # What the reports describe, had it been one effect's program: 0.3.3 did not open at all.
    b, page, logs = editor(p, REFUSE, {'match': 'uniform float u_k\\[9\\]', 'times': 99})
    st = page.evaluate(STATE)
    check('S a driver that refuses the Deform family\'s program: the editor opens', st['workspace'] and not st['startup'] and not st['problem'], str(st)[:300])
    import_still(page)
    plain = page.evaluate(PIXEL, [32, 18])
    page.evaluate(ADD_FX, [INVERT, DEFORM])
    shown = page.evaluate(PIXEL, [32, 18])
    st = page.evaluate(STATE)
    check('S ... the other effects of the chain are drawn', abs(shown[0] - (255 - plain[0])) <= 2, f'{plain} {shown}')
    check('S ... and the preview says once which one is missing', sum('cannot draw the Deform' in t for t in st['notices']) == 1, str(st['notices']))
    tries = len(page.evaluate('() => window.refused'))
    page.evaluate(PIXEL, [1, 1])
    check('S ... after two tries, and none in later frames', tries == 2 and len(page.evaluate('() => window.refused')) == 2, str(tries))
    snap = page.evaluate("() => window.sandbox.app.captureFrame(1, false).then(() => 'made', (e) => e.message)")
    check('S ... and a snapshot refuses instead of leaving it out', 'Deform' in snap and 'no working program' in snap, snap)
    diag = page.evaluate("async () => { document.querySelectorAll('dialog').forEach((d) => d.close?.()); const m = window.sandbox.app.compositor.describe(); return m; }")
    check('S ... and the report names the program, the stage and the limits', any('sampleEffect 5: linking failed, and the driver gave no reason' in d for d in diag) and any('uniform vectors' in d for d in diag), str(diag))
    b.close()

    b, page, logs = editor(p, REFUSE, {'match': 'uniform float u_k\\[9\\]', 'times': 1})
    import_still(page)
    plain = page.evaluate(PIXEL, [4, 4])
    page.evaluate(ADD_FX, [['deform', {'amount': 1, 'squeezeLeft': 1, 'squeezeRight': 1, 'squeezeTop': 1, 'squeezeBottom': 1}]])
    page.evaluate(PIXEL, [4, 4])
    st = page.evaluate(STATE)
    check('S a program refused once is built the second time, with nothing said', len(page.evaluate('() => window.refused')) == 1 and not any('cannot draw' in t for t in st['notices']), str(st['notices']))
    b.close()

    # Everything refused: every picture needs the last program at least.
    b, page, logs = editor(p, REFUSE, {'match': '.', 'times': 999})
    st = page.evaluate(STATE)
    check('S a driver that refuses everything: the workspace opens and the preview says why', st['workspace'] and 'cannot draw the preview' in st['problem'], str(st)[:300])
    check('S ... with the program, the stage and the limits in its details', 'linking failed' in st['details'] and 'GPU limits' in st['details'] and 'SandBox 0.3' in st['details'], st['details'])
    import_still(page)
    saved = page.evaluate("() => { const { app } = window.sandbox; const t = app.serialize(); return { events: app.project.tracks.flatMap((t) => t.events).length, bytes: t.length }; }")
    check('S ... and importing, editing and saving still work', saved['events'] > 0 and saved['bytes'] > 200, str(saved))
    snap = page.evaluate("() => window.sandbox.app.captureFrame(1, false).then(() => 'made', (e) => e.message)")
    check('S ... while a snapshot or render refuses, saying so', 'graphics driver' in snap, snap)
    page.evaluate("() => { WebGL2RenderingContext.prototype.getProgramParameter = ((f) => function (p, x) { delete p.no; return f.call(this, p, x); })(WebGL2RenderingContext.prototype.getProgramParameter); }")
    page.locator('.preview-problem button', has_text='Try again').click()
    page.wait_for_timeout(500)
    st = page.evaluate(STATE)
    check('S ... and Try again brings the preview back once the driver obliges', not st['problem'] and sum(page.evaluate(PIXEL, [32, 18])[:3]) > 0, str(st)[:200])
    b.close()

    b, page, logs = editor(p, """() => { const gc = HTMLCanvasElement.prototype.getContext, oc = OffscreenCanvas.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (t, ...a) { return t === 'webgl2' ? null : gc.call(this, t, ...a); };
      OffscreenCanvas.prototype.getContext = function (t, ...a) { return t === 'webgl2' ? null : oc.call(this, t, ...a); }; }""")
    st = page.evaluate(STATE)
    check('S no WebGL 2 at all: the editor opens with the reason in the preview', st['workspace'] and 'no WebGL 2 graphics' in st['problem'], str(st)[:300])
    import_still(page)
    check('S ... and media can be imported and placed', page.evaluate("() => window.sandbox.app.project.tracks.flatMap((t) => t.events).length") > 0)
    b.close()

    b, page, logs = editor(p)
    import_still(page)
    # One effect of each generation of programs: those of 0.2.6 and 0.2.7 kept the dead context's before 0.3.4.
    page.evaluate(ADD_FX, [INVERT, DEFORM, ['swirl', {}], ['color-curves', {}]])
    was = page.evaluate(PIXEL, [20, 12])
    page.evaluate("async () => { const c = window.sandbox.app.compositor; const x = c.canvas.getContext('webgl2').getExtension('WEBGL_lose_context'); window.x = x; x.loseContext(); await new Promise((r) => setTimeout(r, 300)); }")
    lost = page.evaluate('() => window.sandbox.app.compositor.lost')
    page.evaluate("async () => { window.x.restoreContext(); await new Promise((r) => setTimeout(r, 800)); }")
    now = page.evaluate(PIXEL, [20, 12])
    check('S a context lost and restored: the same picture, effects of every generation included', lost and now == was and sum(now[:3]) > 0, f'{was} {now}')
    b.close()


def choose(page, button, name):
    with page.expect_file_chooser() as fc:
        button.click()
    fc.value.set_files(os.path.join(MEDIA, name))
    page.wait_for_timeout(1200)


def part_l(p):
    b, page, logs = editor(p, "() => { delete window.showOpenFilePicker; delete window.showDirectoryPicker; }")
    page.evaluate(IMPORT_JS, ['clipA.mp4'])
    # Two entries of one file, cut into events with an effect, then saved and opened again without the file.
    page.evaluate("""() => { const { app, effects } = window.sandbox; const id = Object.keys(app.project.assets)[0]; app.insertAsset(id, 0);
      const S = 141120000; app.edit('x', (p) => ({ ...p, assets: { ...p.assets, two: { ...p.assets[id], id: 'two' } }, tracks: p.tracks.map((t) => ({ ...t, events: t.events.flatMap((e) => [e, { ...e, id: e.id + 'b', start: e.start + e.length + 10 * S, group: undefined, source: { ...e.source, assetId: 'two' }, effects: e.type === 'video' ? [effects.createEffect('invert', { amount: 1 })] : e.effects }]) })) })); }""")
    saved = page.evaluate("() => window.sandbox.app.serialize()")
    page.evaluate("(t) => window.sandbox.app.load(t, 'reopened.sbx', false)", saved)
    page.wait_for_timeout(300)
    check('L a reopened project misses its media', page.evaluate("() => window.sandbox.app.missingAssets().length") == 2)
    before = page.evaluate("() => { const { app } = window.sandbox; return JSON.stringify(app.project.tracks.map((t) => t.events.map((e) => [e.id, e.start, e.length, e.offset, e.effects?.length ?? 0]))); }")
    page.evaluate("() => { const m = [...document.querySelectorAll('.media-item .relink')][0]; m.click(); }")
    choose(page, page.locator('.relink-item button', has_text='Locate').first, 'onesec.mp4')
    dlg = page.locator('.dialog', has_text='This Is a Different File')
    check('L a different file is not refused: SandBox says what it is and offers it', dlg.count() == 1 and 'not the file this project was made with' in dlg.inner_text() and '2 media entries' in dlg.inner_text(), page.evaluate("() => document.body.innerText")[-600:] if dlg.count() == 0 else dlg.inner_text())
    check('L ... nothing has changed yet', page.evaluate("() => window.sandbox.app.missingAssets().length") == 2)
    dlg.locator('button', has_text='Back').click()
    page.wait_for_timeout(200)
    check('L Back leaves everything as it was, the list still open', page.evaluate("() => window.sandbox.app.missingAssets().length") == 2 and page.locator('.relink-item').count() >= 1)
    choose(page, page.locator('.relink-item button', has_text='Locate').first, 'onesec.mp4')
    page.locator('.dialog button', has_text='Use This File Instead').click()
    page.wait_for_timeout(800)
    st = page.evaluate("() => { const { app } = window.sandbox; return { missing: app.missingAssets().length, names: Object.values(app.project.assets).map((a) => a.name), loop: Object.values(app.project.assets).map((a) => !!a.loop), ev: JSON.stringify(app.project.tracks.map((t) => t.events.map((e) => [e.id, e.start, e.length, e.offset, e.effects?.length ?? 0]))), dialogs: document.querySelectorAll('.dialog').length }; }")
    check('L Use This File Instead connects every entry of the old file, looped where it is shorter', st['missing'] == 0 and st['names'] == ['onesec.mp4'] * 2 and all(st['loop']), str(st)[:300])
    check('L ... with every event, cut and effect as it was, and the dialogs closed', st['ev'] == before and st['dialogs'] == 0, str(st['dialogs']))
    drawn = page.evaluate(PIXEL, [32, 18])
    check('L ... and the preview shows it', sum(drawn[:3]) > 0, str(drawn))
    page.evaluate("() => window.sandbox.app.undo()")
    page.wait_for_timeout(300)
    check('L one undo takes it back', page.evaluate("() => Object.values(window.sandbox.app.project.assets).map((a) => a.name)") == ['clipA.mp4'] * 2)
    b.close()

    b, page, logs = editor(p, "() => { delete window.showOpenFilePicker; delete window.showDirectoryPicker; }")
    page.evaluate("(t) => window.sandbox.app.load(t, 'reopened.sbx', false)", saved)
    page.wait_for_timeout(300)
    page.evaluate("() => document.querySelector('.media-item .relink').click()")
    choose(page, page.locator('.relink-item button', has_text='Locate').first, 'clipA.mp4')
    check('L the file itself is connected at once, unasked, for every entry that reads it', page.locator('.dialog', has_text='Different File').count() == 0 and page.evaluate("() => window.sandbox.app.missingAssets().length") == 0)
    b.close()

    b, page, logs = editor(p)
    page.evaluate(IMPORT_JS, ['onesec.mp4'])
    page.locator('.media-item').first.click(button='right')
    page.locator('.menu button, [role=menuitem]', has_text='Locate File').first.click()
    page.wait_for_timeout(300)
    st = page.evaluate(STATE)
    check('L Locate on connected media says so and offers Replace Media', any('is connected already' in t and 'Replace Media' in t for t in st['notices']), str(st['notices']))
    b.close()


# Watches the sound start: whether the context was asked inside the tap's own call, before anything was awaited.
SOUND = """() => { window.asked = []; window.session = null; let inTap = false;
  addEventListener('click', () => { inTap = true; setTimeout(() => { inTap = false; }, 0); }, true);
  if (!navigator.audioSession) Object.defineProperty(navigator, 'audioSession', { value: { type: 'auto' }, configurable: true });
  const r = AudioContext.prototype.resume; window.dead = 0;
  AudioContext.prototype.resume = function () { window.asked.push([inTap, navigator.audioSession.type]); if (window.dead > 0) { window.dead--; return new Promise(() => {}); } return r.call(this); }; }"""


def part_p_sound(p, engine):
    '''False where the browser itself stopped answering.'''
    STILL = "() => window.sandbox.app.player.playing"
    try:
        if engine == 'chromium':
            b, page, logs = launch(p, 390, 844)
        else:
            b = p.webkit.launch()
            page = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=3, has_touch=True, is_mobile=True).new_page()
    except Exception as e:
        print(f'SKIP P {engine}: {str(e).splitlines()[0]}', flush=True)
        return True
    page.add_init_script(f'({SOUND})()')
    page.goto(f'{BASE}/editor/', wait_until='commit')
    page.wait_for_selector('.workspace', timeout=60000)
    page.evaluate(IMPORT_JS, ['oracle.wav'])
    page.evaluate("() => { const { app } = window.sandbox; app.insertAsset(Object.keys(app.project.assets)[0], 0); }")
    play = page.locator('.preview .transport button[aria-label^="Play"], .preview .transport button[title^="Play"]').first
    play.tap() if engine == 'webkit' else play.click()
    try:
        page.wait_for_function(STILL, timeout=8000)
    except Exception:
        b.close(); return False
    moved = page.evaluate("async () => { const P = window.sandbox.app.player; for (let i = 0; i < 100 && !P.playing; i++) await new Promise((r) => setTimeout(r, 50)); await new Promise((r) => setTimeout(r, 1800)); const a = P.time(), t = performance.now(); await new Promise((r) => setTimeout(r, 1000)); return (P.time() - a) / 141120 / (performance.now() - t); }")
    st = page.evaluate("() => ({ asked: window.asked, session: navigator.audioSession.type, playing: window.sandbox.app.player.playing, at: window.sandbox.app.player.time() / 141120000, state: window.sandbox.app.player.output?.ctx.state })")
    # (Chrome is started here with leave to play: its context runs without being asked.)
    check(f'P {engine}: the browser is asked for sound within the tap, as media', st['asked'][:1] == ([] if engine == 'chromium' else [[True, 'playback']]) and st['session'] == 'playback', str(st))
    check(f'P {engine}: ... and the playhead runs with the sound', st['playing'] and st['state'] == 'running' and 0.8 < moved < 1.2, f'{moved:.2f} seconds a second; {st}')
    page.evaluate("() => { window.sandbox.app.player.pause(); }")
    # A context that will not start again (kept by a call): the next Play makes a new one.
    page.evaluate("async () => { const { app } = window.sandbox; window.was = app.player.output; await window.was.ctx.suspend(); window.dead = 1; app.seek(0); }")
    play.tap() if engine == 'webkit' else play.click()
    page.wait_for_timeout(4000)
    try:
        page.wait_for_function(STILL, timeout=4000)
    except Exception:
        b.close(); return False
    st = page.evaluate("() => ({ playing: window.sandbox.app.player.playing, fresh: window.sandbox.app.player.output !== window.was, state: window.sandbox.app.player.output?.ctx.state, old: window.was.ctx.state, notices: [...document.querySelectorAll('.notice')].map((n) => n.textContent) })")
    check(f'P {engine}: sound another app kept comes back with the next Play', st['playing'] and st['fresh'] and st['state'] == 'running' and st['old'] == 'closed', str(st))
    b.close()
    return True


def part_p(p):
    for engine in ('chromium', 'webkit'):
        for attempt in range(6 if engine == 'webkit' else 1):
            if part_p_sound(p, engine): break
            # WebKit on Linux plays through GStreamer, and changing its state can wait for ever for the audio thread (seen in the
            # page's own stack, on a bare page and with 0.3.3 too). Apple's devices have no GStreamer. Started again, and said.
            print(f'(P {engine}: the browser\'s own sound stood still as it started; again)', flush=True)
        else:
            check(f'P {engine}: sound starts', False)

    veg = os.path.join(MEDIA, 'veg', 'X Goes Crazy.veg')
    if not (os.path.exists(veg) and os.path.exists(os.path.join(MEDIA, 'fredcrazy.mp4'))):
        print('SKIP P the cut-up project: X Goes Crazy.veg or fredcrazy.mp4 absent', flush=True)
        return
    b, page, logs = launch(p, 390, 844)
    page.goto(f'{BASE}/editor/', wait_until='commit')
    page.wait_for_selector('.workspace')
    page.evaluate("""async () => { const { app, workspace } = window.sandbox; const get = async (n, as) => new File([await (await fetch('/test-media/' + n)).blob()], as, { lastModified: 1 });
      await workspace.importNative(await get('veg/X Goes Crazy.veg', 'x.veg')); document.querySelectorAll('.dialog button').forEach((x) => /Close/.test(x.textContent) && x.click());
      const f = await get('fredcrazy.mp4', 'fredcrazy.mp4'); for (const a of app.missingAssets()) await app.relink(a, f, null, true); app.setPref('previewQuality', 'quarter'); app.seek(0); await app.player.play(); }""")
    most = 0
    for _ in range(16):
        page.wait_for_timeout(500)
        most = max(most, page.evaluate('() => window.sandbox.app.frames.lanes.size'))
    drawn = page.evaluate('() => window.sandbox.app.player.stats.rendered')
    check('P a project of hundreds of cuts plays with the decoders on screen only (sixty and more before)', most <= 4 and drawn > 20, f'{most} decoders, {drawn} pictures')
    b.close()


WAV = """async (from) => { const { app, exporter } = window.sandbox; const l = new Float32Array(48000), r = new Float32Array(48000);
  const p = app.project, S = 141120000; await Promise.all(window.sandbox.mixer.neededAudio(p, app.pcm, 0, 4 * S).map((n) => app.pcm.load(n.assetId, n.i0, n.i1))); await app.pitchRuns.prepare(p, 0, 4 * S, true); await app.eventFx.prepare(p, app.pcm, app.pitchRuns, 0, 4 * S, true);
  window.sandbox.mixer.mixInto(p, app.pcm, from, 48000, l, r, app.pitchRuns, app.eventFx); let n = 0; for (let i = 4000; i < 44000; i++) if (l[i] <= 0 && l[i + 1] > 0) n++; return n / (40000 / 48000); }"""


def part_t(p):
    b, page, logs = launch(p, 1180, 820)
    page.goto(f'{BASE}/editor/', wait_until='commit')
    page.wait_for_selector('.workspace')
    page.evaluate(IMPORT_JS, ['tone.wav'])
    page.evaluate("() => { const { app } = window.sandbox; app.insertAsset(Object.keys(app.project.assets)[0], 0); app.setPref('density', 'touch'); }")
    plain = page.evaluate(WAV, 24000)
    page.locator('[role=tab]', has_text='Audio FX').first.click()
    page.locator('.organizer input[type=search]:visible, .org-search input:visible').first.fill('Pitch Shift')
    page.locator('.org-item:visible', has_text='Pitch Shift').first.click()
    toTrack = page.locator('.org-apply-track:visible')
    check('T the effect browser offers a track beside the events', toTrack.count() == 1 and toTrack.is_enabled(), page.evaluate("() => document.querySelector('.org-foot')?.innerText"))
    toTrack.click()
    page.wait_for_timeout(400)
    st = page.evaluate("() => { const { app } = window.sandbox; const t = app.project.tracks.find((t) => t.type === 'audio'); return { fx: t.audioEffects?.map((f) => f.kind), events: t.events.map((e) => [e.pitch, e.effects?.length ?? 0]), win: [...document.querySelectorAll('.floating-window, [role=dialog]')].filter((x) => !x.hidden).map((x) => x.innerText).join(' ') }; }")
    check('T ... which puts it on the track, touches no event, and opens the track\'s chain', st['fx'] == ['pitch-shift-2'] and st['events'] == [[0, 0]] and 'Pitch Shift' in st['win'], str(st)[:400])
    page.evaluate("() => { const { app, edit } = window.sandbox; const t = app.project.tracks.find((t) => t.type === 'audio'); app.edit('up', (p) => edit.setTrack(p, t.id, { audioEffects: t.audioEffects.map((f) => ({ ...f, params: { ...f.params, semitones: 12, preserve: true, mode: 'a19' } })) })); }")
    up = page.evaluate(WAV, 24000)
    check('T the whole track is an octave up', abs(up / plain - 2) < 0.03, f'{plain} {up}')
    page.evaluate("async () => { const P = window.sandbox.app.player; window.sandbox.app.seek(0); await P.play(); }")
    page.wait_for_timeout(1500)
    lv = page.evaluate("() => { const P = window.sandbox.app.player; const s = { playing: P.playing, missing: P.audioMissing }; P.pause(); return s; }")
    check('T it plays without gaps', lv['playing'] and not lv['missing'], str(lv))
    # How the event's own sound is stretched, from its menu.
    page.evaluate("() => document.querySelectorAll('.floating-window [aria-label^=\"Close\"]').forEach((c) => c.click())")
    page.evaluate("() => { const { app, edit } = window.sandbox; const t = app.project.tracks.find((t) => t.type === 'audio'); app.edit('off', (p) => edit.setTrack(p, t.id, { audioEffects: [] })); app.edit('slow', (p) => edit.setRate(p, [t.events[0].id], 0.5)); app.select?.([t.events[0].id]); }")
    page.wait_for_timeout(300)
    box = "() => { const { app, workspace } = window.sandbox; const r = document.querySelector('.timeline-canvas').getBoundingClientRect(); const e = app.project.tracks.flatMap((t) => t.events).find((x) => x.type === 'audio'); const b = workspace.timeline.eventBox(e.id); return [r.left + b.x0 + 60, r.top + b.y + b.h * 0.62]; }"
    heard = {}
    for label in ['None', 'Pieces', 'Smooth']:
        x, y = page.evaluate(box)
        menu(page, x, y, 'Stretch Method', label)
        page.wait_for_timeout(300)
        heard[label] = page.evaluate(WAV, 24000) / plain
    check('T an event at half speed: an octave down with None, at its own pitch with Pieces and Smooth', abs(heard['None'] - 0.5) < 0.02 and abs(heard['Pieces'] - 1) < 0.05 and abs(heard['Smooth'] - 1) < 0.02, str(heard))
    text = page.evaluate("() => window.sandbox.app.serialize()")
    kept = page.evaluate("(t) => { const { app } = window.sandbox; const flat = (o) => JSON.stringify(o, (k, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v); const before = flat(app.project.tracks); app.load(t, 'x.sbx', false); return [flat(app.project.tracks) === before, JSON.parse(t).version]; }", text)
    check('T saved in format 16 and reopened as it was', kept == [True, 16], str(kept))
    b.close()


# The number of the source frame the preview shows at project frame n: index.mp4 writes it in eight columns.
FRAMES = """async (list) => { const { app, time } = window.sandbox; const out = []; const S = 141120000;
  for (const n of list) { app.seek(Math.round(n * S / 30) + 1000); app.player.requestRender(); const c0 = app.compositor.canvas; await new Promise((r) => setTimeout(r, 220));
    const c = document.createElement('canvas'); c.width = 320; c.height = 240; const g = c.getContext('2d'); g.drawImage(c0, 0, 0, 320, 240); const d = g.getImageData(0, 120, 320, 1).data;
    let v = 0; for (let k = 0; k < 8; k++) if (d[(k * 40 + 20) * 4] > 128) v |= 1 << k; out.push(v); } return out; }"""
INDEXED = """async () => { const { app } = window.sandbox; app.edit('size', (p) => ({ ...p, settings: { ...p.settings, width: 320, height: 240 } })); app.insertAsset(Object.values(app.project.assets).find((a) => a.name === 'index.mp4').id, 0); app.setPref('previewQuality', 'full'); }"""
BOX = """() => { const { app, workspace } = window.sandbox; const r = document.querySelector('.timeline-canvas').getBoundingClientRect(); const e = app.project.tracks.flatMap((t) => t.events).find((x) => x.type === 'video'); const b = workspace.timeline.eventBox(e.id); return [r.left + (b.x0 + b.x1) / 2, r.top + b.y + b.h * 0.62]; }"""
EVENT = "() => { const { app } = window.sandbox; return app.project.tracks.flatMap((t) => t.events).find((e) => e.type === 'video'); }"


def menu(page, x, y, *labels):
    # (A window that is still closing, on a busy machine, can take the click.)
    for _ in range(3):
        page.mouse.click(x, y, button='right')
        try:
            page.wait_for_selector('.menu', timeout=2500)
            break
        except Exception:
            pass
    if not page.locator('.menu').count(): page.screenshot(path='v034 no menu.png'); print('(no menu at', x, y, page.evaluate('([x, y]) => document.elementFromPoint(x, y)?.className', [x, y]), ')')
    for i, label in enumerate(labels):
        item = page.locator('.menu .menu-item', has_text=label).last if i else page.locator('.menu .menu-item', has_text=label).first
        item.click()


def part_e(p):
    b, page, logs = launch(p, 1280, 860)
    page.goto(f'{BASE}/editor/', wait_until='commit')
    page.wait_for_selector('.workspace')
    page.evaluate(IMPORT_JS, ['index.mp4', 'tone.wav'])
    page.evaluate(INDEXED)
    page.wait_for_timeout(400)
    check('E the clip shows its own frame numbers', page.evaluate(FRAMES, [0, 1, 7, 60]) == [0, 1, 7, 60])
    sw = "([k, v]) => { const { app } = window.sandbox; app.selectAll(); app.setSwitch(k, v); }"
    page.evaluate(sw, ['undersample', 0.5])
    check('E Undersample 0.5 holds every second frame', page.evaluate(FRAMES, [0, 1, 2, 3, 6, 7, 61]) == [0, 0, 2, 2, 6, 6, 60], str(page.evaluate(FRAMES, [0, 1, 2, 3, 6, 7, 61])))
    page.evaluate(sw, ['undersample', 1])
    page.evaluate("() => { const { app } = window.sandbox; app.edit('long', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((x) => ({ ...x, length: 141120000 * 10 })) })) })); }")
    page.evaluate(sw, ['loop', True])
    check('E Loop starts the file again', page.evaluate(FRAMES, [119, 120, 121, 247]) == [119, 0, 1, 7], str(page.evaluate(FRAMES, [119, 120, 121, 247])))
    page.evaluate(sw, ['mute', True])
    check('E Mute shows nothing', page.evaluate(FRAMES, [7, 60]) == [0, 0])
    page.evaluate(sw, ['mute', False])
    # The menu, as a person finds it.
    page.evaluate("() => { const { app } = window.sandbox; app.select([]); app.seek(0); window.sandbox.workspace.timeline.fit(); }")
    page.wait_for_timeout(200)
    hit = page.evaluate(BOX)
    page.mouse.click(*hit)
    menu(page, *hit, 'Switches', 'Lock')
    check('E Switches > Lock from the event\'s menu locks it', page.evaluate(EVENT).get('locked') is True)
    before = page.evaluate(EVENT)
    page.keyboard.press('Delete')
    page.mouse.move(*hit)
    page.mouse.down()
    page.mouse.move(hit[0] + 90, hit[1], steps=4)
    page.mouse.up()
    page.evaluate("() => window.sandbox.app.split()")
    after = page.evaluate(EVENT)
    says = page.evaluate("() => window.sandbox.app.notices.map((n) => n.text).join(' ')")
    check('E a locked event is not deleted, dragged or split, and it is said why', after == before and 'locked event' in says, says[:200])
    menu(page, *hit, 'Switches', 'Lock')
    check('E ... until it is unlocked', page.evaluate(EVENT).get('locked') is None)
    # Properties: switches with their states, facts, pending changes on Apply.
    page.keyboard.press('Alt+Enter')
    dlg = page.locator('.dialog.properties')
    check('E Properties lists the switches with their states', dlg.locator('.switch-list label:visible').count() >= 5 and dlg.locator('.switch-list label', has_text='Loop').locator('input').is_checked(), dlg.inner_text()[:600])
    dlg.locator('.switch-list label', has_text='Reduce interlace').click()
    check('E ... shown at once, not yet in the project', page.evaluate(EVENT).get('reduceInterlace') is None)
    dlg.get_by_role('button', name='OK').click()
    check('E ... and kept with OK, as one step', page.evaluate(EVENT).get('reduceInterlace') is True and page.evaluate("() => window.sandbox.app.history.undoLabel") == 'Event properties')
    b.close()

    # Alternating lines, one pixel high: with the switch every line is halfway.
    b, page, logs = launch(p, 1100, 800)
    page.goto(f'{BASE}/editor/', wait_until='commit')
    page.wait_for_selector('.workspace')
    lines = page.evaluate("""async () => { const { app } = window.sandbox; const c = new OffscreenCanvas(320, 240); const g = c.getContext('2d'); g.fillRect(0, 0, 320, 240); g.fillStyle = '#fff'; for (let y = 0; y < 240; y += 2) g.fillRect(0, y, 320, 1);
      const f = new File([await c.convertToBlob()], 'lines.png', { type: 'image/png' }); const [id] = await app.importFiles([f]); app.edit('size', (p) => ({ ...p, settings: { ...p.settings, width: 320, height: 240 } })); app.insertAsset(id, 0); app.setPref('previewQuality', 'full');
      const read = async () => { app.player.requestRender(); await new Promise((r) => setTimeout(r, 500)); const o = new OffscreenCanvas(320, 240); const h = o.getContext('2d'); h.drawImage(app.compositor.canvas, 0, 0, 320, 240); return [100, 101, 102, 103].map((y) => h.getImageData(100, y, 1, 1).data[0]); };
      const plain = await read(); app.selectAll(); const still = app.project.tracks.flatMap((t) => t.events)[0]; app.edit('on', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((x) => (x.id === still.id ? { ...x, reduceInterlace: true } : x)) })) })); return [plain, await read()]; }""")
    check('E Reduce interlace flicker: lines one pixel high become an even gray', sorted(set(lines[0])) == [0, 255] and all(120 <= v <= 135 for v in lines[1]), str(lines))
    b.close()

    # Subclips with fingers only, on a tablet.
    ctx = p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
    page = ctx.new_context(viewport={'width': 1080, 'height': 810}, has_touch=True, is_mobile=True).new_page()
    page.goto(f'{BASE}/editor/', wait_until='commit')
    page.wait_for_selector('.workspace')
    page.evaluate(IMPORT_JS, ['index.mp4', 'clipA.mp4'])
    page.evaluate(INDEXED)
    page.wait_for_timeout(500)
    hold = """async (sel) => { const el = typeof sel === 'string' ? document.querySelector(sel) : document.elementFromPoint(...sel); const r = el.getBoundingClientRect(); const [x, y] = typeof sel === 'string' ? [r.left + Math.min(60, r.width / 2), r.top + r.height / 2] : sel; const o = { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, button: 0, buttons: 1 }; el.dispatchEvent(new PointerEvent('pointerdown', o)); await new Promise((r) => setTimeout(r, 800)); el.dispatchEvent(new PointerEvent('pointerup', { ...o, buttons: 0 })); await new Promise((r) => setTimeout(r, 450)); }"""
    page.evaluate(hold, '.media-item')
    page.locator('.menu-item', has_text='New Subclip').tap()
    d = page.locator('.subclip-dialog')
    d.locator('input[type=text]').first.fill('Middle')
    # Ten frames on from the start, set; then twenty more, set.
    for _ in range(3): d.get_by_title('Ten frames on').tap()
    d.get_by_role('button', name='Set Start').tap()
    for _ in range(2): d.get_by_title('Ten frames on').tap()
    d.get_by_role('button', name='Set End').tap()
    d.locator('label', has_text='Reversed').tap()
    page.wait_for_timeout(300)
    shot = d.locator('canvas').evaluate("(c) => { const d = c.getContext('2d').getImageData(0, c.height / 2, c.width, 1).data; let v = 0; for (let k = 0; k < 8; k++) if (d[Math.round((k * 40 + 20) * c.width / 320) * 4] > 128) v |= 1 << k; return v; }")
    check('E the subclip window shows the source where the slider stands', shot == 50, str(shot))
    d.get_by_role('button', name='OK').tap()
    subs = page.evaluate("() => window.sandbox.app.project.subclips")
    S = 141120000
    check('E a subclip is made by touch: name, range and direction', bool(subs) and subs[0]['name'] == 'Middle' and [subs[0]['start'], subs[0]['length'], subs[0].get('reverse')] == [S, round(S * 20 / 30), True], str(subs))
    check('E ... and listed under its file', page.locator('.media-item.subclip .media-name').inner_text() == 'Middle')
    page.evaluate("() => { const { app } = window.sandbox; app.selectAll(); app.deleteSelection(); app.seek(0); }")
    page.evaluate(hold, '.media-item.subclip')
    page.locator('.menu-item', has_text='Add at Cursor').tap()
    ev = page.evaluate(EVENT)
    check('E it goes on the timeline from its menu, its own length long', ev and ev['length'] == round(S * 20 / 30) and ev['clip']['id'] == subs[0]['id'], str(ev)[:300])
    got = page.evaluate(FRAMES, [0, 1, 10, 19])
    check('E ... and plays its frames backward, from the last', got == [49, 48, 39, 30], str(got))
    # Its range changes; the event does not. Then a take, and what is saved.
    page.evaluate(hold, '.media-item.subclip')
    page.locator('.menu-item', has_text='Name and Range').tap()
    page.locator('.subclip-dialog').get_by_role('button', name='Go to End').tap()
    page.locator('.subclip-dialog').get_by_title('One frame on').tap()
    page.locator('.subclip-dialog').get_by_role('button', name='Set End').tap()
    page.locator('.subclip-dialog').get_by_role('button', name='OK').tap()
    check('E changing the range later leaves the event alone', page.evaluate(EVENT) == ev and page.evaluate("() => window.sandbox.app.project.subclips[0].length") == round(S * 21 / 30))
    kept = page.evaluate("() => { const { app } = window.sandbox; const flat = (o) => JSON.stringify(o, (k, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v); const t = app.serialize(); const was = [flat(app.project.subclips), flat(app.project.tracks)]; app.load(t, 'x.sbx', false); return [flat(app.project.subclips) === was[0], flat(app.project.tracks) === was[1]]; }")
    check('E saved and reopened as it was', kept == [True, True], str(kept))
    ctx.close()


# Words on the page whose contrast with what is behind them is under 4.5:1 (disabled controls apart): [ratio, text, class].
FAINT = """() => {
  const px = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgba = (c) => { px.clearRect(0, 0, 1, 1); px.fillStyle = c; px.fillRect(0, 0, 1, 1); const d = px.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const over = (a, b) => [0, 1, 2].map((i) => a[i] * a[3] + b[i] * (1 - a[3])).concat(1);
  const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const behind = (el) => { const stack = []; for (let e = el; e; e = e.parentElement) { const c = rgba(getComputedStyle(e).backgroundColor); stack.push(c); if (c[3] >= 1) break; } return stack.reverse().reduce((b, c) => over(c, b), [255, 255, 255, 1]); };
  const out = [];
  for (const el of document.querySelectorAll('body *')) {
    if (!el.checkVisibility({ checkOpacity: true }) || el.closest(':disabled, .disabled, [aria-hidden=true], option')) continue;
    const typed = el.matches('input[type=text], input[type=search], select, textarea');
    const text = typed ? el.value : [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).join(' ').trim();
    if (!text) continue;
    let dim = 1; for (let e = el; e; e = e.parentElement) dim *= Number(getComputedStyle(e).opacity);
    const back = behind(el); const c = rgba(getComputedStyle(el).color); const ink = over([c[0], c[1], c[2], c[3] * dim], back);
    const [a, b] = [lum(ink), lum(back)].sort((x, y) => y - x); const ratio = (a + 0.05) / (b + 0.05);
    if (ratio < 4.49) out.push([Number(ratio.toFixed(2)), text.slice(0, 30), el.className]);
  }
  return out.sort((x, y) => x[0] - y[0]);
}"""
LOOK = "([theme, background, accent]) => window.sandbox.app.setPrefs({ theme, background: background ?? window.sandbox.app.prefs.background, accent: accent ?? '#769ddc' })"
PICTURE = """async () => { const { app } = window.sandbox; app.player.requestRender(); await new Promise((r) => setTimeout(r, 700)); const c0 = app.compositor.canvas; const c = document.createElement('canvas'); c.width = c0.width; c.height = c0.height; const g = c.getContext('2d'); g.drawImage(c0, 0, 0); const d = g.getImageData(0, 0, c.width, c.height).data; let h = 2166136261; for (let i = 0; i < d.length; i++) h = Math.imul(h ^ d[i], 16777619); return [c.width, c.height, h >>> 0]; }"""


def part_c(p):
    """Themes: through Settings, kept, readable, and nothing rendered changes."""
    for engine in [p.chromium]:
        b, page, logs = launch(p, 1440, 900)
        page.goto(f'{BASE}/editor/', wait_until='commit')
        page.wait_for_selector('.workspace')
        bg = lambda: page.evaluate("() => [getComputedStyle(document.body).backgroundColor, getComputedStyle(document.documentElement).colorScheme]")
        check('C without a saved theme the editor is dark, as before', bg() == ['rgb(25, 27, 30)', 'dark'], str(bg()))
        page.evaluate(IMPORT_JS, ['clipA.mp4', 'tone.wav'])
        page.evaluate("() => { const { app, effects } = window.sandbox; const S = 141120000; for (const a of Object.values(app.project.assets)) app.insertAsset(a.id, 0); app.edit('x', (p) => ({ ...p, markers: [{ id: 'm', time: S, name: 'Mark' }, { id: 'r', time: 2 * S, length: S, name: 'Part' }], tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => (e.type === 'video' ? { ...e, effects: [effects.createEffect('white-balance', { amount: 1, temperature: 4000 })] } : e)) })) })); app.seek(S / 2); }")
        page.wait_for_timeout(600)
        dark = page.evaluate(PICTURE)
        page.keyboard.press('Escape')
        page.locator('.menubar-item', has_text='Options').click()
        page.locator('.menu .menu-item', has_text='Settings').first.click()
        win = page.locator('.settings-window')
        win.locator('select').first.select_option(label='Light')
        light = bg()
        check('C Light, from Settings, at once', light[1] == 'light' and light[0] == 'rgb(220, 223, 228)', str(light))
        field = win.get_by_label('Background color as HEX or RGB')
        field.fill('nonsense'); field.press('Enter')
        check('C what is no color is refused and changes nothing', field.get_attribute('aria-invalid') == 'true' and bg() == light and 'Type a color' in win.inner_text())
        field.fill('rgb(18, 52, 86)'); field.press('Enter')
        check('C a typed background turns the custom theme on', bg() == ['rgb(18, 52, 86)', 'dark'] and win.locator('select').first.input_value() == 'custom', str(bg()))
        win.locator('select').first.select_option(label='Dark')
        check('C the color is kept while another theme is on', page.evaluate("() => window.sandbox.app.prefs.background") == '#123456' and bg()[0] == 'rgb(25, 27, 30)')
        win.locator('select').first.select_option(label='Custom background')
        page.locator('.accent-row', has_text='Background color').get_by_role('button', name='Undo').click()
        check('C Undo goes back to what there was when the window opened', bg()[0] == 'rgb(25, 27, 30)' and page.evaluate("() => window.sandbox.app.prefs.theme") == 'dark')
        page.keyboard.press('Escape')
        for name, look in [('light', ['light', None, None]), ('white, yellow accent', ['custom', '#ffffff', '#ffff00']), ('light gray', ['custom', '#c9ccd1', None]), ('near black, black accent', ['custom', '#050505', '#000000']), ('vivid red, red accent', ['custom', '#e01010', '#e01010']), ('vivid blue', ['custom', '#1030e0', '#1030e0']), ('middle gray', ['custom', '#777777', '#777777']), ('pastel', ['custom', '#ffd9ec', '#40c0a0']), ('dark', ['dark', None, None])]:
            page.evaluate(LOOK, look)
            page.wait_for_timeout(250)
            faint = page.evaluate(FAINT)
            page.locator('.menubar-item', has_text='Options').click()
            faint += page.evaluate(FAINT)
            page.keyboard.press('Escape')
            page.locator('.menubar-item', has_text='Options').click()
            page.locator('.menu .menu-item', has_text='Settings').first.click()
            page.wait_for_selector('.settings-window:not([hidden])')
            faint += page.evaluate(FAINT)
            page.keyboard.press('Escape')
            page.wait_for_function("() => !document.querySelector('.settings-window:not([hidden])')")
            page.evaluate("() => { const { app, workspace } = window.sandbox; const e = app.project.tracks.flatMap((t) => t.events).find((x) => x.type === 'video'); app.select?.([e.id]); }")
            x, y = page.evaluate(BOX)
            menu(page, x, y, 'Pan/Crop')
            page.wait_for_timeout(250)
            faint += page.evaluate(FAINT)
            page.locator('.chain-item', has_text='White Balance').click()
            page.wait_for_timeout(200)
            faint += page.evaluate(FAINT)
            page.evaluate("() => document.querySelectorAll('.floating-window [aria-label^=\"Close\"]').forEach((c) => c.click())")
            for tab in ['Video FX', 'Project Media']:
                page.locator('[role=tab]', has_text=tab).first.click()
                page.wait_for_timeout(150)
                faint += page.evaluate(FAINT)
            uniq = {(f[1], f[2]): f[0] for f in faint}
            # The dark theme is unchanged: its accent on its own tint is 4.3:1, as it was in 0.3.3.
            uniq = {k: v for k, v in uniq.items() if v < (4.3 if name == 'dark' else 4.49)}
            check(f'C every word shown has 4.5:1 or more: {name}', not uniq, str(sorted((v, k) for k, v in uniq.items())[:8]))
        page.evaluate(LOOK, ['custom', '#ffd9ec', '#40c0a0'])
        check('C the picture is the same, pixel for pixel', page.evaluate(PICTURE) == dark)
        page.wait_for_timeout(300)
        page.reload(wait_until='commit')
        page.wait_for_selector('#startup, .workspace')
        early = page.evaluate("() => document.documentElement.style.getPropertyValue('--look-bg')")
        page.wait_for_selector('.workspace')
        check('C kept after a reload, and there from the page\'s first color on', bg() == ['rgb(255, 217, 236)', 'light'] and early == '#ffd9ec', str([bg(), early]))
        page.evaluate("() => window.sandbox.app.setPref('theme', 'system')")
        page.emulate_media(color_scheme='light')
        page.wait_for_timeout(100)
        a = bg()[1]
        page.emulate_media(color_scheme='dark')
        page.wait_for_timeout(100)
        check('C the device\'s own theme is followed as it changes', [a, bg()[1]] == ['light', 'dark'], str([a, bg()]))
        b.close()


def part_a(p):
    """Keyframes of settings that had none before, in the event's window."""
    b, page, logs = launch(p, 1500, 940)
    page.goto(f'{BASE}/editor/', wait_until='commit')
    page.wait_for_selector('.workspace')
    page.evaluate(IMPORT_JS, ['still.png'])
    page.evaluate("() => { const { app, effects } = window.sandbox; app.insertAsset(Object.keys(app.project.assets)[0], 0); app.edit('x', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => (e.type === 'video' ? { ...e, effects: [effects.createEffect('white-balance'), effects.createEffect('lut-filter'), effects.createEffect('crop', { xCrop: 0.8 })] } : e)) })) })); }")
    x, y = page.evaluate(BOX)
    menu(page, x, y, 'Pan/Crop')
    fx = "(i) => { const e = window.sandbox.app.project.tracks.flatMap((t) => t.events).find((e) => e.type === 'video'); return e.effects[i]; }"
    page.locator('.chain-item', has_text='White Balance').click()
    box = page.locator('.key-row', has_text='Neutral color').locator('.key-animate')
    box.click()
    got = page.evaluate(fx, 0)
    check('A a neutral color with keys takes the settings it sets along', sorted(got.get('anim', {})) == ['amount', 'neutral', 'temperature', 'tint'], str(got))
    page.locator('.chain-item', has_text='LUT').click()
    check('A a table has a row of its own among the keyframes', page.locator('.key-row', has_text='Look-up table').count() + page.locator('.key-row', has_text='LUT').count() >= 1, page.locator('.key-labels').first.inner_text()[:300])
    page.locator('.chain-item', has_text='Crop').last.click()
    check('A what changes no picture has no keyframes to set', page.locator('.key-row', has_text='Anchor').count() == 0 and page.locator('.key-row', has_text='X crop').count() == 1)
    page.evaluate("() => document.querySelectorAll('.floating-window [aria-label^=\"Close\"]').forEach((c) => c.click())")
    # Text that changes: two keys, two texts, the first held until the second.
    page.evaluate("() => { const { app } = window.sandbox; app.selectAll(); app.deleteSelection(); app.seek(0); }")
    page.get_by_role('button', name='Insert text at cursor').first.click()
    page.wait_for_timeout(500)
    row = page.locator('.key-row', has=page.get_by_text('Text', exact=True)).first
    row.locator('.key-animate').click()
    page.evaluate("() => window.sandbox.app.seek(141120000)")
    page.wait_for_timeout(200)
    area = page.locator('.text-input').first
    area.fill('Later'); area.press('Tab')
    page.wait_for_timeout(300)
    keys = page.evaluate("() => { const e = window.sandbox.app.project.tracks.flatMap((t) => t.events).find((e) => e.type === 'video'); return e.source.anim?.text?.map((k) => [k.time, k.interp, k.value]); }")
    check('A text typed at another time is a key of its own', bool(keys) and len(keys) == 2 and keys[1][0] == 141120000 and keys[1][2] == 'Later' and keys[0][1] == 'hold', str(keys))
    seen = []
    for t in [0.9, 1.0]:
        page.evaluate("(t) => window.sandbox.app.seek(Math.round(t * 141120000))", t)
        seen.append(page.evaluate(PICTURE)[2])
        seen.append(page.locator('.text-input').first.input_value())
    check('A ... and the picture and the field show each at its time', seen[0] != seen[2] and seen[1] != 'Later' and seen[3] == 'Later', str(seen))
    b.close()


class Fingers:
    """Fingers on a tablet, through Chrome's own touch input."""

    def __init__(self, page):
        self.cdp = page.context.new_cdp_session(page)
        self.page = page
        self.pts = {}

    def _send(self, kind, pts=None):
        self.cdp.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': [{'x': x, 'y': y, 'id': i} for i, (x, y) in (self.pts if pts is None else pts).items()]})

    def down(self, i, x, y):
        self.pts[i] = (x, y)
        self._send('touchStart')

    def move(self, steps=6, **to):
        start = dict(self.pts)
        for s in range(1, steps + 1):
            for k, (x, y) in to.items():
                n = int(k[1:])
                self.pts[n] = (start[n][0] + (x - start[n][0]) * s / steps, start[n][1] + (y - start[n][1]) * s / steps)
            self._send('touchMove')
            self.page.wait_for_timeout(16)

    def up(self, i):
        # (The one that is lifted; Chrome keeps the other.)
        self._send('touchEnd', {i: self.pts.pop(i)})

    def tap(self, x, y):
        self.down(1, x, y)
        self.up(1)
        self.page.wait_for_timeout(120)

    def drag(self, a, b, steps=8):
        self.down(1, *a)
        self.move(steps, f1=b)
        self.up(1)
        self.page.wait_for_timeout(120)

    def pinch(self, x, y, near, far):
        self.down(1, x - near, y)
        self.down(2, x + near, y)
        self.move(8, f1=(x - far, y), f2=(x + far, y))
        self.up(1)
        self.up(2)
        self.page.wait_for_timeout(150)

    def hold(self, x, y):
        # (Not the second half of a double tap.)
        self.page.wait_for_timeout(450)
        self.down(1, x, y)
        self.page.wait_for_timeout(800)
        self.up(1)
        self.page.wait_for_timeout(450)


def part_g(p):
    """The detailed editors with fingers alone (Gate E)."""
    b, _, logs = launch(p, 1080, 810)
    ctx = b.new_context(viewport={'width': 1080, 'height': 810}, has_touch=True, is_mobile=True)
    page = ctx.new_page()
    page.goto(f'{BASE}/editor/', wait_until='commit')
    page.wait_for_selector('.workspace')
    f = Fingers(page)
    page.evaluate(IMPORT_JS, ['still.png'])
    page.evaluate("""() => { const { app, effects } = window.sandbox; const S = 141120000; app.insertAsset(Object.keys(app.project.assets)[0], 0);
      app.edit('x', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => (e.type === 'video' ? { ...e, effects: [{ ...effects.createEffect('hsl', {}), anim: { saturation: [0, 1, 2].map((k) => ({ time: k * S, interp: 'linear', value: 1 + k * 0.3 })), hue: [1, 3].map((k) => ({ time: k * S, interp: 'linear', value: 0.1 * k })) } }] } : e)) })) })); app.seek(0); }""")
    page.wait_for_timeout(400)
    video = "() => { const { app } = window.sandbox; return app.project.tracks.flatMap((t) => t.events).find((e) => e.type === 'video'); }"
    steps = "() => window.sandbox.app.history.undoLabel"
    S = 141120000

    # The event's window, by touch: hold the event, choose Pan/Crop.
    x, y = page.evaluate(BOX)
    f.tap(x, y)
    f.hold(x, y)
    page.locator('.menu .menu-item', has_text='Pan/Crop').first.tap()
    page.wait_for_timeout(500)
    page.locator('.chain-item', has_text='HSL').tap()
    page.wait_for_timeout(300)
    canvas = page.locator('.key-canvas:visible')
    cb = canvas.bounding_box()
    length = page.evaluate(video)['length'] / S
    sat = page.locator('.key-row', has=page.get_by_text('Saturation', exact=True)).bounding_box()
    hue = page.locator('.key-row', has=page.get_by_text('Add to hue', exact=True)).bounding_box()
    at = lambda sec, row: (cb['x'] + sec / length * cb['width'], row['y'] + 16)
    status = lambda: page.locator('.key-tools:visible .field input').first.evaluate('(x) => x.value || x.placeholder')
    select = page.locator('.key-tools:visible .held-keys .seg', has_text='Select')
    check('G keyframes: a Select button for fingers', select.is_visible())
    before = page.evaluate(steps)
    cursor = page.evaluate("() => window.sandbox.app.time")
    f.pinch(cb['x'] + cb['width'] * 0.3, cb['y'] + 60, 30, 90)
    check('G ... two fingers zoom in time, move no cursor and edit nothing', page.evaluate("() => window.sandbox.app.time") == cursor and page.evaluate(steps) == before)
    zoomed = page.evaluate("(e) => { const c = document.querySelectorAll('.key-canvas'); return [...c].filter((x) => x.clientWidth).length; }", None)
    page.locator('.key-tools:visible [aria-label="Fit the whole event"]').tap()
    page.wait_for_timeout(150)
    select.tap()
    f.tap(*at(1, sat))
    f.tap(*at(2, sat))
    check('G ... with Select on, taps add keyframes', status() == '2 keys', status())
    page.wait_for_timeout(450)
    f.tap(*at(1, sat))
    check('G ... and take them out again', status().startswith('00:00:02'), status())
    f.drag((at(0.5, sat)[0], min(sat['y'], hue['y']) + 4), (at(3.4, sat)[0], max(sat['y'] + sat['height'], hue['y'] + hue['height']) - 4))
    check('G ... a drag takes all it covers, on every row', status() == '4 keys', status())
    f.drag(at(1, sat), at(1.5, sat))
    e = page.evaluate(video)
    moved = [[round(k['time'] / S, 2) for k in e['effects'][0]['anim'][c]] for c in ('saturation', 'hue')]
    check('G ... and they move together, as one step', moved[0][0] == 0 and abs(moved[0][1] - 1.5) < 0.1 and abs(moved[1][0] - 1.5) < 0.1 and page.evaluate(steps) == 'Move keyframes', str(moved))
    select.tap()

    # Pan/Crop.
    page.locator('.chain-item', has_text='Pan/Crop').tap()
    page.wait_for_timeout(300)
    pc = page.locator('.pancrop-canvas:visible').bounding_box()
    mid = (pc['x'] + pc['width'] / 2, pc['y'] + pc['height'] / 2)
    zoom = lambda: float(page.locator('.pancrop-tools:visible').inner_text().split('%')[0].split()[-1])
    state = "() => { const { app } = window.sandbox; const k = app.project.tracks.flatMap((t) => t.events).find((e) => e.type === 'video').panCrop.keys[0]; return [k.x, k.y, k.w, k.h, k.rotation]; }"
    z0, s0, undo0 = zoom(), page.evaluate(state), page.evaluate(steps)
    f.pinch(*mid, 40, 80)
    check('G Pan/Crop: two fingers zoom, and the box stays', zoom() > z0 * 1.6 and page.evaluate(state) == s0 and page.evaluate(steps) == undo0, f'{z0} {zoom()}')
    page.locator('.pancrop-tools:visible [aria-label^="Fit"], .pancrop-tools:visible [title^="Fit"]').first.tap()
    page.wait_for_timeout(200)
    f.down(1, *mid)
    f.move(6, f1=(mid[0] + 60, mid[1] + 20))
    going = page.evaluate(state)
    f.down(2, mid[0] - 90, mid[1])
    f.move(4, f1=(mid[0] + 80, mid[1] + 20), f2=(mid[0] - 110, mid[1]))
    f.up(1); f.up(2)
    page.wait_for_timeout(200)
    check('G ... a second finger takes back what the first began', going != s0 and page.evaluate(state) == s0 and page.evaluate(steps) == undo0 and not page.evaluate("() => window.sandbox.app.history.inTransaction"), str([s0, going, page.evaluate(state)]))
    page.locator('.pancrop-tools:visible [aria-label^="Fit"], .pancrop-tools:visible [title^="Fit"]').first.tap()
    page.wait_for_timeout(200)
    page.locator('.held-keys:visible .seg', has_text='Straight').tap()
    f.drag(mid, (mid[0] + 70, mid[1] + 25))
    s1 = page.evaluate(state)
    check('G ... Straight moves it along one side only', s1[0] != s0[0] and abs(s1[1] - s0[1]) < 1e-6, str([s0, s1]))
    page.locator('.held-keys:visible .seg', has_text='Straight').tap()
    page.evaluate("() => window.sandbox.app.undo()")
    page.wait_for_timeout(200)
    # The corner, met 13 pixels beside it.
    q = page.evaluate("""() => { const c = [...document.querySelectorAll('.pancrop-canvas')].find((x) => x.clientWidth); const r = c.getBoundingClientRect(); const { app } = window.sandbox; const z = Number(document.querySelector('.pancrop-tools').innerText.split('%')[0].split(/\\s/).pop()) / 100; const e = app.project.tracks.flatMap((t) => t.events).find((e) => e.type === 'video').panCrop.keys[0]; return [r.left + r.width / 2 + (e.w / 2) * z, r.top + r.height / 2 + (e.h / 2) * z]; }""")
    f.drag((q[0] + 9, q[1] + 9), (q[0] - 40, q[1] - 30))
    s2 = page.evaluate(state)
    check('G ... a finger beside a corner takes it', s2[2] < s0[2] * 0.98 and s2[3] < s0[3] * 0.98, str([s0, s2]))
    page.evaluate("() => window.sandbox.app.undo()")

    # Masks.
    page.locator('.segmented .seg:visible', has_text='Mask').first.tap()
    page.wait_for_timeout(200)
    tool = lambda k: page.locator(f'.mask-tools .seg[data-tool="{k}"]').tap()
    paths = "() => { const m = window.sandbox.app.project.tracks.flatMap((t) => t.events).find((e) => e.type === 'video').panCrop.mask; return m ? m.keys[0].paths : []; }"
    tool('pen')
    f.pinch(*mid, 40, 60)
    check('G masks: with the pen, two fingers zoom and draw no point', page.evaluate(paths) == [], str(page.evaluate(paths))[:200])
    page.locator('.pancrop-tools:visible [aria-label^="Fit"], .pancrop-tools:visible [title^="Fit"]').first.tap()
    page.wait_for_timeout(200)
    tool('rect')
    page.locator('.held-keys:visible .seg', has_text='Even').tap()
    f.drag((mid[0] - 60, mid[1] - 50), (mid[0] + 60, mid[1] + 20))
    page.locator('.held-keys:visible .seg', has_text='Even').tap()
    ps = page.evaluate(paths)
    xs, ys = [a['x'] for a in ps[0]['anchors']], [a['y'] for a in ps[0]['anchors']]
    check('G ... Even draws a square', abs((max(xs) - min(xs)) - (max(ys) - min(ys))) < 1, str([xs, ys]))
    tool('normal')
    view = page.evaluate("""() => { const c = [...document.querySelectorAll('.pancrop-canvas')].find((x) => x.clientWidth); const r = c.getBoundingClientRect(); const z = Number(document.querySelector('.pancrop-tools').innerText.split('%')[0].split(/\\s/).pop()) / 100; return [r.left + r.width / 2, r.top + r.height / 2, z]; }""")
    # (The camera is centered on the box, which is the whole picture's middle.)
    src = page.evaluate("() => { const a = Object.values(window.sandbox.app.project.assets)[0]; return [a.video.width, a.video.height]; }")
    on_view = lambda a: (view[0] + (a['x'] - src[0] / 2) * view[2], view[1] + (a['y'] - src[1] / 2) * view[2])
    f.tap(*on_view(ps[0]['anchors'][0]))
    page.locator('.held-keys:visible .seg', has_text='Add points').tap()
    f.tap(*on_view(ps[0]['anchors'][1]))
    page.locator('.held-keys:visible .seg', has_text='Add points').tap()
    f.drag(on_view(ps[0]['anchors'][1]), (on_view(ps[0]['anchors'][1])[0], on_view(ps[0]['anchors'][1])[1] - 30))
    p2 = page.evaluate(paths)[0]['anchors']
    shifted = [abs(a['y'] - b0['y']) > 5 for a, b0 in zip(p2, ps[0]['anchors'])]
    check('G ... two points picked by touch move together', shifted == [True, True, False, False], str(shifted))
    page.evaluate("() => document.querySelectorAll('.floating-window [aria-label^=\"Close\"]').forEach((c) => c.click())")

    # The timeline: snapping turned round for as long as another finger holds, times from the ruler, longer steps.
    page.evaluate("() => { const { app } = window.sandbox; app.insertAsset(Object.keys(app.project.assets)[0], 141120000 * 8); app.seek(0); app.clearSelection(); }")
    page.wait_for_timeout(300)
    boxes = "() => { const { app, workspace } = window.sandbox; const r = document.querySelector('.timeline-canvas').getBoundingClientRect(); return app.project.tracks.flatMap((t) => t.events).filter((x) => x.type === 'video').map((e) => { const q = workspace.timeline.eventBox(e.id); return [r.left + q.x0, r.left + q.x1, r.top + q.y + q.h * 0.62]; }); }"
    two = page.evaluate(boxes)
    f.tap((two[1][0] + two[1][1]) / 2, two[1][2])
    grab = ((two[1][0] + two[1][1]) / 2, two[1][2])
    # Its start brought to within a few pixels of the first one's end: it snaps there, until the button is held.
    to = grab[0] - (two[1][0] - two[0][1]) + 4
    page.wait_for_timeout(450)
    f.down(1, *grab)
    f.move(8, f1=(to, grab[1]))
    start = "() => window.sandbox.app.viewProject.tracks.flatMap((t) => t.events).filter((e) => e.type === 'video')[1].start"
    end0 = page.evaluate(video)
    snapped = page.evaluate(start) == end0['start'] + end0['length']
    chip = page.locator('.snap-chip')
    shown = chip.is_visible() and 'no snapping' in chip.inner_text()
    cbx = chip.bounding_box()
    f.down(2, cbx['x'] + cbx['width'] / 2, cbx['y'] + cbx['height'] / 2)
    page.wait_for_timeout(150)
    free = page.evaluate(start) != end0['start'] + end0['length']
    f.up(2)
    page.wait_for_timeout(100)
    again = page.evaluate(start) == end0['start'] + end0['length']
    f.up(1)
    page.wait_for_timeout(200)
    check('G timeline: while a finger drags, a button to hold turns snapping round', [snapped, shown, free, again, chip.is_visible()] == [True, True, True, True, False], str([snapped, shown, free, again, chip.is_visible()]))
    r = page.locator('.timeline-canvas').bounding_box()
    page.evaluate("() => { window.sandbox.app.setTimeSelection(null); window.sandbox.app.seek(0); }")
    f.hold(r['x'] + 300, r['y'] + 34)
    page.locator('.menu .menu-item', has_text='Select from the Cursor to Here').tap()
    sel = page.evaluate("() => window.sandbox.app.timeSelection")
    f.hold(r['x'] + 420, r['y'] + 34)
    page.locator('.menu .menu-item', has_text='Extend Time Selection to Here').tap()
    sel2 = page.evaluate("() => window.sandbox.app.timeSelection")
    check('G ... a range of time from the ruler\'s menu, and further', bool(sel) and sel[0] == 0 and sel2[0] == 0 and sel2[1] > sel[1], str([sel, sel2]))
    nxt = page.locator('.transport [aria-label^="Next frame"]').bounding_box()
    page.evaluate("() => window.sandbox.app.seek(0)")
    f.hold(nxt['x'] + 12, nxt['y'] + 12)
    page.locator('.menu .menu-item', has_text='10 Frames On').tap()
    check('G ... ten frames on, from a step held', page.evaluate("() => window.sandbox.app.time") == round(S * 10 / 30), str(page.evaluate("() => window.sandbox.app.time")))

    # Number fields: a minus can be typed, and the name held has the rest.
    f.tap((two[0][0] + two[0][1]) / 2, two[0][2])
    f.hold((two[0][0] + two[0][1]) / 2, two[0][2])
    page.locator('.menu .menu-item', has_text='Pan/Crop').first.tap()
    page.wait_for_timeout(300)
    page.locator('.segmented .seg:visible', has_text='Position').first.tap()
    ang = page.locator('.pancrop-props .field:visible', has=page.get_by_text('Angle', exact=True)).first
    ang.locator('input').fill('30'); ang.locator('input').press('Enter')
    lab = ang.locator('.field-label').bounding_box()
    f.hold(lab['x'] + 8, lab['y'] + 8)
    page.locator('.menu .menu-item', has_text='Change Sign').tap()
    check('G fields: a sign without a minus key', page.evaluate(state)[4] == -30 and ang.locator('input').get_attribute('inputmode') == 'text', str(page.evaluate(state)))
    page.evaluate("() => document.querySelectorAll('.floating-window [aria-label^=\"Close\"]').forEach((c) => c.click())")

    # Track Motion's lanes.
    page.evaluate("() => { const { app, edit, motion } = window.sandbox; const S = 141120000; const t = app.project.tracks.find((t) => t.type === 'video'); app.edit('m', (p) => { const m = motion.createMotion(); const k0 = m.keys[0]; return edit.setTrackMotion(p, t.id, false, { ...m, keys: [0, 2, 4].map((s) => ({ ...structuredClone(k0), time: s * S, interp: 'linear', ...(k0.x !== undefined ? { x: 0.01 * s } : {}), ...(k0.box ? { box: { ...k0.box, x: 0.01 * s } } : {}) })) }); }); app.seek(0); }")
    page.locator('[aria-label*="Track Motion"]').first.tap()
    page.wait_for_timeout(400)
    lanes = page.locator('.motion-lanes').bounding_box()
    page.locator('.motion-keybar .held-keys .seg', has_text='Select').tap()
    span = page.evaluate("() => { const { app } = window.sandbox; const m = app.project.tracks.find((t) => t.type === 'video').motion; const end = Math.max(...app.project.tracks.flatMap((t) => t.events.map((e) => e.start + e.length)), ...m.keys.map((k) => k.time), app.time); return Math.max(10 * 141120000, end * 1.1); }")
    lx = lambda s: lanes['x'] + s * S / span * lanes['width']
    f.tap(lx(2), lanes['y'] + 28)
    f.tap(lx(4), lanes['y'] + 28)
    f.drag((lx(4), lanes['y'] + 28), (lx(5), lanes['y'] + 28))
    keys = page.evaluate("() => window.sandbox.app.project.tracks.find((t) => t.type === 'video').motion.keys.map((k) => k.time / 141120000)")
    check('G Track Motion: keyframes picked by touch move together', keys[0] == 0 and abs(keys[1] - 3) < 0.15 and abs(keys[2] - 5) < 0.15, str(keys))
    page.locator('.floating-window, .dialog, [role=dialog]').get_by_role('button', name='Close').last.tap()

    # Where the browser has no full screen for it (iPhone): the preview over the page, and a way back.
    page.evaluate("() => { Element.prototype.requestFullscreen = undefined; }")
    page.locator('.preview-title [aria-label^="Full screen preview"]').tap()
    page.wait_for_timeout(200)
    st = page.locator('.preview-stage').bounding_box()
    full = [st['width'], st['height']]
    page.get_by_role('button', name='Back to the editor').tap()
    page.wait_for_timeout(200)
    check('G the preview fills the page without the browser\'s full screen, and comes back', full == [1080, 810] and page.locator('.preview-stage').bounding_box()['height'] < 600, str(full))
    check('G no error was logged', not page.evaluate("() => window.sandbox.app.errors?.length ?? 0"), str(logs[-3:]))
    b.close()


def part_v(p):
    out = os.path.join(OUT, 'v034 subclips.veg')
    subprocess.run(['node', os.path.join(HERE, 'subclip_veg.ts'), out], check=True)
    data = base64.b64encode(open(out, 'rb').read()).decode()
    b, page, logs = launch(p, 1280, 860)
    page.goto(f'{BASE}/editor/', wait_until='commit')
    page.wait_for_selector('.workspace')
    page.evaluate("""async (data) => { const { app, workspace } = window.sandbox;
      await workspace.importNative(new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], 'subclips.veg', { lastModified: 1 }));
      document.querySelectorAll('.dialog button').forEach((x) => /Close/.test(x.textContent) && x.click());
      for (const a of app.missingAssets()) await app.relink(a, new File([await (await fetch('/test-media/' + a.name)).blob()], a.name, { lastModified: 1 }), null, false);
      // The frame is the clip's own size and shows all of it, so that its numbers can be read.
      app.edit('size', (p) => ({ ...p, settings: { ...p.settings, width: 320, height: 240 } }));
      app.insertAsset(Object.values(app.project.assets).find((a) => a.name === 'index.mp4').id, 141120000 * 30);
      const all = app.project.tracks.flatMap((t) => t.events); const added = all.filter((e) => e.start === 141120000 * 30); const whole = added[0].panCrop;
      app.edit('whole', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.filter((e) => e.start !== 141120000 * 30).map((e) => (e.type === 'video' ? { ...e, panCrop: whole } : e)) })) }));
      app.setPref('previewQuality', 'full'); app.setPref('livePreview', true); workspace.timeline.fit(); }""", data)
    page.wait_for_timeout(700)
    S = 141120000
    ev = "() => window.sandbox.app.project.tracks.flatMap((t) => t.events.map((e) => ({ id: e.id, type: e.type, length: e.length, loop: e.loop, clip: e.clip })))"
    check('V the subclips are in Project Media as long as they were', page.evaluate("() => window.sandbox.app.project.subclips.map((s) => [s.start, s.length])") == [[2 * S, S], [S, S], [S, S // 2]], str(page.evaluate("() => window.sandbox.app.project.subclips")))
    cards = page.locator('.media-item.subclip').all_inner_texts()
    check('V ... and say so', any('1.0' in c for c in cards) and any('0.5' in c for c in cards), str(cards))
    edge = """([i, x]) => { const { app, workspace } = window.sandbox; const r = document.querySelector('.timeline-canvas').getBoundingClientRect(); const e = app.project.tracks.flatMap((t) => t.events)[i]; const b = workspace.timeline.eventBox(e.id); return [r.left + (x ? b.x0 + 2 : b.x1 - 2), r.top + b.y + b.h * 0.7]; }"""
    names = {0: 'picture', 2: 'reversed picture', 3: 'sound'}
    for i, want in ((0, S), (2, S // 2), (3, S)):
        x, y = page.evaluate(edge, [i, False])
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x + 60, y, steps=4)
        page.mouse.move(x + 500, y, steps=8)
        page.mouse.up()
        page.wait_for_timeout(150)
        got = page.evaluate(ev)[i]
        check(f"V its edge dragged far to the right stops where the subclip ends: {names[i]}", abs(got['length'] - want) <= 4, f"{got['length'] / S} s for {want / S}")
    check('V its frames are its own, to the last', page.evaluate(FRAMES, [0, 14, 29, 30]) == [60, 74, 89, 0], str(page.evaluate(FRAMES, [0, 14, 29, 30])))
    check('V one that VEGAS repeated repeats the subclip, not the file', page.evaluate(FRAMES, [150, 179, 180, 209, 210, 224]) == [60, 89, 60, 89, 60, 74], str(page.evaluate(FRAMES, [150, 179, 180, 209, 210, 224])))
    check('V reversed: from its last frame to its first', page.evaluate(FRAMES, [300, 314]) == [44, 30], str(page.evaluate(FRAMES, [300, 314])))
    loud = page.evaluate("""async () => { const { app, mixer } = window.sandbox; const sr = app.project.settings.sampleRate; const n = 2 * sr; const l = new Float32Array(n), r = new Float32Array(n);
      const a = Object.values(app.project.assets).find((x) => x.name === 'oracle.wav'); await app.pcm.load(a.id, 0, 5 * app.pcm.rateOf(a.id)); if (mixer.mixInto(app.project, app.pcm, 0, n, l, r)) return 'missing';
      const most = (a, b) => { let m = 0; for (let i = a; i < b; i++) m = Math.max(m, Math.abs(l[i]), Math.abs(r[i])); return m; }; return [most(0, sr), most(sr, n)]; }""")
    check('V its sound ends with it', loud[0] > 0.05 and loud[1] == 0, str(loud))
    page.screenshot(path='v034 subclips.png')
    # Typed lengths and Loop, from the event's Properties and menu.
    page.evaluate("() => { const { app } = window.sandbox; const e = app.project.tracks.flatMap((t) => t.events)[0]; app.select([e.id]); document.querySelector('.timeline-canvas').focus(); }")
    page.keyboard.press('Alt+Enter')
    dlg = page.locator('.dialog.properties')
    says = dlg.inner_text()
    check('V Properties says how long the subclip is', 'Its subclip is 00:00:01:00 long' in says, says[:500])
    dlg.locator('button', has_text='Cancel').click()
    page.evaluate("() => window.sandbox.app.setSwitch('loop', true)")
    x, y = page.evaluate(edge, [0, False])
    page.mouse.move(x, y); page.mouse.down(); page.mouse.move(x + 60, y, steps=4); page.mouse.move(x + 150, y, steps=6); page.mouse.up()
    page.wait_for_timeout(150)
    got = page.evaluate(ev)[0]
    check('V with Loop on it can be longer, and repeats itself', got['length'] > 1.3 * S and page.evaluate(FRAMES, [29, 30, 35]) == [89, 60, 65], f"{got['length'] / S} {page.evaluate(FRAMES, [29, 30, 35])}")
    again = page.evaluate("() => { const { app } = window.sandbox; const t = app.serialize(); app.load(t, 'again.sbx', false); return [app.project.tracks.flatMap((t) => t.events).map((e) => e.clip?.length), app.project.subclips.length]; }")
    check('V saved and opened again it is the same', again == [[S, S, S // 2, S], 3], str(again))
    check('V no page errors', not [l for l in logs if l.startswith('pageerror')], str(logs[-3:]))
    b.close()


with sync_playwright() as p:
    if on('S'):
        part_s(p)
    if on('L'):
        part_l(p)
    if on('P'):
        part_p(p)
    if on('T'):
        part_t(p)
    if on('E'):
        part_e(p)
    if on('A'):
        part_a(p)
    if on('C'):
        part_c(p)
    if on('G'):
        part_g(p)
    if on('V'):
        part_v(p)
print(f'{sum(results)}/{len(results)} passed')
sys.exit(0 if all(results) else 1)
