"""The owner's regression project end to end (private media in tests/e2e/media:
`test 0.1.1.sbx` with its render `baseline-test 0.1.1.mp4`, or the 0.1.0 `test.sbx` with
`baseline-test.mp4`, plus fredcrazy.mp4): open (format 1, migrated to format 2 defaults),
relink, play and scrub, edit with undo/redo back to the original, save a copy and reopen
it, then render the unmodified project through the Render dialog into a real file (OPFS)
and compare the decoded result with the render the saving version made.
BASELINE=<file in media/> compares with another render instead; RENDER_NAME names the output."""
import base64, json, os, subprocess, sys, time
import numpy as np
import harness
from playwright.sync_api import sync_playwright
from harness import serve, launch, MEDIA, OUT, migrated

# The newest owner fixture present: (project, render made by the version that saved it, fps, frames).
FIXTURES = [('test 0.1.2.sbx', 'baseline-test 0.1.2.mp4', 60, 304), ('test 0.1.1.sbx', 'baseline-test 0.1.1.mp4', 60, 304), ('test.sbx', 'baseline-test.mp4', 30, 152)]
SBX, BASELINE, FPS, FRAMES = next(f for f in FIXTURES if os.path.exists(os.path.join(MEDIA, f[0])))
print(f'fixture: {SBX}')
srv = serve()
url = f'http://127.0.0.1:{srv.server_address[1]}/'
sbx = open(os.path.join(MEDIA, SBX)).read()
# An older file is held (and saved) as format 3: the same project in the representation that keeps its meaning.
original = migrated(json.loads(sbx)['project'])
failures = []

def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + (f' — {detail}' if detail else ''))
    if not ok: failures.append(name)

RELINK = """async () => { const { app } = window.sandbox;
  const f = new File([await (await fetch('/test-media/fredcrazy.mp4')).blob()], 'fredcrazy.mp4', { lastModified: 1696201022000 });
  return await app.relink(Object.values(app.project.assets)[0], f, null); }"""
PROJECT = "() => JSON.parse(window.sandbox.app.serialize()).project"

with sync_playwright() as p:
    b, page, logs = launch(p)
    page.goto(url)
    page.wait_for_function('window.sandbox')
    page.evaluate('async (t) => { await window.sandbox.workspace.openText(t, "test.sbx"); }', sbx)
    check('1. opens with no content changes beyond the format 3 representation (crossfade relationships, parameter channels, text generator)', page.evaluate(PROJECT) == original)
    check('2. the original media relinks (fingerprint 5664a05d…)', page.evaluate(RELINK))
    proj = page.evaluate(PROJECT)
    check('3. 4 tracks and 49 events, timing, groups, transforms, effects, text and keyframes intact', proj == original and len(proj['tracks']) == 4 and sum(len(t['events']) for t in proj['tracks']) == 49)
    t0 = time.time()
    while time.time() - t0 < 15:
        d = page.evaluate("() => { const l = window.sandbox.app.library; return !!l.thumbnail('d7cc75f79e74') && !!l.waveform('d7cc75f79e74'); }")
        if d: break
        time.sleep(0.2)
    check('5. thumbnails and waveforms regenerate', d)

    # Scrub every frame of the project, then play.
    scrub = page.evaluate("""async () => { const { app } = window.sandbox; const ft = 141120000 / FPS; let n = 0; const t0 = performance.now();
      for (let i = 0; i < FRAMES; i++) { app.seek(i * ft); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); n++; }
      return { frames: n, ms: (performance.now() - t0) / n }; }""".replace('FPS', str(FPS)).replace('FRAMES', str(FRAMES)))
    check(f'7. scrubbing all {FRAMES} frames', scrub['frames'] == FRAMES, f"{scrub['ms']:.1f} ms per frame step (software WebGL)")
    page.evaluate('() => window.sandbox.app.seek(0)')
    page.evaluate('() => window.sandbox.app.player.play()')
    time.sleep(2.5)
    played = page.evaluate('() => { const a = window.sandbox.app; const t = a.time / 141120000; a.player.pause(); return { t, dropped: a.player.droppedFrames }; }')
    check('7. playback advances on the audio clock', played['t'] > 1.5, json.dumps(played))

    # Representative edits, then undo back to the original and redo forward again.
    page.evaluate("""() => { const { app } = window.sandbox;
      app.seek(141120000 * 2.5); app.select(['257ae9e1e4a6']); app.split();
      app.select(['b25a281b6fc2']); app.duplicate();
      app.edit('Move', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => e.id === '1d0b79f8e2d6' ? { ...e, start: e.start + 4704000 } : e) })) }));
      app.selectAll(); app.copy(); app.deleteSelection(); app.paste(); }""")
    edited = page.evaluate(PROJECT)
    steps = page.evaluate('() => { const h = window.sandbox.app.history; let n = 0; while (h.canUndo) { window.sandbox.app.undo(); n++; } return n; }')
    check('8. edits undo back to the exact original', page.evaluate(PROJECT) == original and steps == 5, f'{steps} undo steps')
    page.evaluate('() => { while (window.sandbox.app.history.canRedo) window.sandbox.app.redo(); }')
    check('8. redo restores the edited state', page.evaluate(PROJECT) == edited)
    page.evaluate('() => { while (window.sandbox.app.history.canUndo) window.sandbox.app.undo(); }')

    # Save a copy (a real file handle in the origin private file system) and reopen it.
    page.evaluate("""async () => { const root = await navigator.storage.getDirectory();
      const h = await root.getFileHandle('test-copy.sbx', { create: true }); window.showSaveFilePicker = async () => h; }""")
    page.evaluate('() => window.sandbox.workspace.save(true)')
    copy = page.evaluate("async () => (await (await (await navigator.storage.getDirectory()).getFileHandle('test-copy.sbx')).getFile()).text()")
    check(f'9. saved copy (format {harness.FORMAT_VERSION}) holds the unmodified project', json.loads(copy)['project'] == original and json.loads(copy)['version'] == harness.FORMAT_VERSION and not page.evaluate('() => window.sandbox.app.dirty'))
    page.evaluate('async (t) => { await window.sandbox.workspace.openText(t, "test-copy.sbx"); }', copy)
    page.evaluate(RELINK)
    t0 = time.time()
    while time.time() - t0 < 15:
        d = page.evaluate("() => { const l = window.sandbox.app.library; return !!l.thumbnail('d7cc75f79e74') && !!l.waveform('d7cc75f79e74'); }")
        if d: break
        time.sleep(0.2)
    check('10-11. reopened copy matches, with thumbnails and waveforms', page.evaluate(PROJECT) == original and d)

    # Render through the dialog into a real FileSystemWritableFileStream.
    page.evaluate("""async () => { const root = await navigator.storage.getDirectory();
      const h = await root.getFileHandle('test-render.mp4', { create: true }); window.showSaveFilePicker = async () => h; }""")
    page.keyboard.press('Control+m')
    page.wait_for_selector('.dialog button.primary:not([disabled])', timeout=30000)
    t0 = time.time()
    page.locator('.dialog button.primary').click()
    page.wait_for_function("() => !document.querySelector('.dialog')", timeout=600_000)
    secs = time.time() - t0
    note = page.evaluate('() => window.sandbox.app.notices.at(-1)?.text')
    check('12. render completes', note and note.startswith('Rendered test-render.mp4'), f'{note} ({secs:.1f} s wall, {FRAMES / secs:.1f} fps)')
    data = page.evaluate("async () => { const f = await (await (await navigator.storage.getDirectory()).getFileHandle('test-render.mp4')).getFile(); const b = new Uint8Array(await f.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); }")
    out = os.path.join(OUT, os.environ.get('RENDER_NAME', 'owner_render.mp4'))
    open(out, 'wb').write(base64.b64decode(data))
    errs = [l for l in logs if l.startswith('pageerror') or l.startswith('error')]
    check('no console errors', not errs, '; '.join(errs[:3]))
    b.close()

# 13. Independent decoding and comparison with the 0.1.0 render.
probe = json.loads(subprocess.run(['ffprobe', '-v', 'error', '-count_frames', '-show_entries', 'stream=codec_type,codec_name,profile,width,height,r_frame_rate,nb_read_frames,sample_rate,channels,duration:format=duration', '-of', 'json', out], capture_output=True, text=True).stdout)
v = next(s for s in probe['streams'] if s['codec_type'] == 'video')
a = next((s for s in probe['streams'] if s['codec_type'] == 'audio'), None)
check(f'13. 1920×1080 H.264 at {FPS} fps, {FRAMES} frames, ~5.0667 s', v['width'] == 1920 and v['height'] == 1080 and v['r_frame_rate'] == f'{FPS}/1' and int(v['nb_read_frames']) == FRAMES and abs(float(v['duration']) - 5.066667) < 0.001, json.dumps(v))
check('13. stereo 48 kHz audio', a and int(a['sample_rate']) == 48000 and a['channels'] == 2, json.dumps(a))
dec = subprocess.run(['ffmpeg', '-v', 'error', '-i', out, '-f', 'null', '-'], capture_output=True, text=True)
check('13. decodes without errors (ffmpeg)', dec.returncode == 0 and not dec.stderr.strip(), dec.stderr[:300])

base = os.path.join(MEDIA, os.environ.get('BASELINE', BASELINE))
if not os.path.exists(base):
    print(f'SKIP 13. {os.path.basename(base)} is not here: not compared with the owner\'s render of this project (check_v014.py compares the 0.1.3 one)')
    sys.exit(1 if failures else 0)
def frames(path):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-vf', 'scale=480:270', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], capture_output=True).stdout
    return np.frombuffer(raw, np.uint8).reshape(-1, 270, 480, 3).astype(np.float32)
fa, fb = frames(out), frames(base)
diff = np.abs(fa - fb).mean(axis=(1, 2, 3))
worst = int(diff.argmax())
print(f'     per-frame mean abs difference vs the baseline render (480×270): median {np.median(diff):.2f}, max {diff.max():.2f} at frame {worst}')
check('13. picture matches the baseline render frame by frame (within encoder differences)', len(fa) == len(fb) and np.median(diff) < 4 and diff.max() < 12)

def pcm(path):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-f', 'f32le', '-ac', '2', '-ar', '48000', '-'], capture_output=True).stdout
    return np.frombuffer(raw, np.float32).reshape(-1, 2)
pa, pb = pcm(out), pcm(base)
n = min(len(pa), len(pb))
xa, xb = pa[:n, 0], pb[:n, 0]
lags = range(-2048, 2049)
corr = [float(np.dot(xa[2048:n - 2048], xb[2048 + k:n - 2048 + k])) for k in lags]
lag = list(lags)[int(np.argmax(corr))]
aligned_b = pb[2048 + lag:n - 2048 + lag]
aligned_a = pa[2048:n - 2048]
snr = 10 * np.log10(np.sum(aligned_b ** 2) / max(1e-12, np.sum((aligned_a - aligned_b) ** 2)))
print(f'     audio vs the baseline render: best alignment {lag} samples ({lag / 48:.2f} ms), SNR {snr:.1f} dB (baseline {os.environ.get("BASELINE", BASELINE)}; this render {a["codec_name"] if a else "none"})')
check('13. audio aligns with the baseline render within one AAC frame and matches in content', abs(lag) <= 1024 and snr > 15)
sys.exit(1 if failures else 0)
