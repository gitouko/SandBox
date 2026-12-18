"""Checks 0.2.8's source timing (tests/browser/timing.html through Vite in real Chrome): how a VEGAS
project reads the timing oracle's frames and samples with its AAC laid out each way, and five
generations of renders put back in as the project's media. Each render is then read again here,
independently, with ffmpeg: its edit list, its frames' own indices and where its sound lies.

  sh tests/e2e/make_media.sh && python3 tests/e2e/check_v028.py
"""
import base64, os, signal, struct, subprocess, sys, time, urllib.request
import numpy as np
from playwright.sync_api import sync_playwright
import harness

ROOT = os.path.join(harness.HERE, '..', '..')
OUT = os.path.join(harness.OUT, 'v028')
PORT = 5207
SR, FRAMES, HALF = 48000, 150, 75


def audio_edit(path):
    """Media time of the audio track's edit list (None without one)."""
    data = open(path, 'rb').read()

    def walk(start, end):
        pos = start
        while pos + 8 <= end:
            size, typ = struct.unpack('>I4s', data[pos:pos + 8])
            yield pos, size, typ
            pos += size
    for pos, size, typ in walk(0, len(data)):
        if typ != b'moov':
            continue
        for p2, s2, t2 in walk(pos + 8, pos + size):
            if t2 != b'trak' or b'soun' not in data[p2:p2 + s2]:
                continue
            i = data.find(b'elst', p2, p2 + s2)
            if i < 0:
                return None
            version = data[i + 4]
            return struct.unpack('>q' if version else '>i', data[i + 12 + (8 if version else 4):i + 12 + (16 if version else 8)])[0]


def indices(path):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-vf', 'format=gray', '-fps_mode', 'passthrough', '-f', 'rawvideo', '-'], capture_output=True).stdout
    f = np.frombuffer(raw, np.uint8).reshape(-1, 180, 320)
    return [int(sum((1 << b) for b in range(10) if x[90, b * 32 + 16] > 128)) for x in f]


def chirp(t):
    return 0.5 * np.sin(2 * np.pi * (150 * t + 300 * t * t))


def sound_lag(path, ahead):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-ac', '2', '-ar', str(SR), '-f', 'f32le', '-'], capture_output=True).stdout
    x = np.frombuffer(raw, np.float32).reshape(-1, 2)[:, 0]
    n = FRAMES * 1001 * SR // 30000
    t = (np.arange(n) / SR + ahead) % (n / SR)
    y = chirp(t)
    a, b = x[2000:n - 2000], y[2000:n - 2000]
    best = max(((float(np.dot(np.roll(a, -k), b) / (np.linalg.norm(a) * np.linalg.norm(b))), k) for k in range(-8, 9)))
    return best[1], best[0]


def main():
    os.makedirs(OUT, exist_ok=True)
    vite = subprocess.Popen(['npx', 'vite', '--port', str(PORT), '--strictPort'], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    ok = True
    try:
        local = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        for _ in range(900):
            try:
                local.open(f'http://localhost:{PORT}/'); break
            except Exception:
                time.sleep(0.2)
        else:
            sys.exit('Vite did not start')
        with sync_playwright() as p:
            b, page, logs = harness.launch(p)
            page.set_default_timeout(1_800_000)
            page.goto(f'http://localhost:{PORT}/tests/browser/timing.html')
            page.wait_for_function('window.done === true', timeout=1_800_000)
            for r in page.evaluate('window.results'):
                ok &= r['pass']
                print(('PASS ' if r['pass'] else 'FAIL ') + r['name'] + ' — ' + r['detail'])
            renders = page.evaluate('window.renders')
            meta = page.evaluate('window.meta')
            for e in logs:
                if 'error' in e.lower() and '404' not in e:
                    print('log:', e[:300])
            b.close()
    finally:
        os.killpg(vite.pid, signal.SIGTERM)
    # Independently, with ffmpeg: what each render holds.
    edits = {}
    for name, data in sorted(renders.items()):
        path = os.path.join(OUT, name)
        open(path, 'wb').write(base64.b64decode(data))
        n = int(name.split('gen')[1].split('.')[0])
        edits[name] = audio_edit(path)
        got = indices(path)
        want = [(k + n * HALF) % FRAMES for k in range(FRAMES)]
        good = got == want
        ok &= good
        print(('PASS ' if good else 'FAIL ') + f'{name}: ffmpeg reads its {len(got)} frames as the oracle\'s {n * HALF} ahead' + ('' if good else f' — first differences {[(k, g, w) for k, (g, w) in enumerate(zip(got, want)) if g != w][:5]}'))
        lag, corr = sound_lag(path, n * HALF * 1001 / 30000)
        good = lag == 0 and corr > 0.95
        ok &= good
        print(('PASS ' if good else 'FAIL ') + f'{name}: ffmpeg finds its sound {n * 2.5025:.4f} s ahead of the oracle, lag {lag}, correlation {corr:.4f} (audio edit list at {edits[name]})')
    for n in range(1, 6):
        a, b = edits.get(f'lead-gen{n}.mp4'), edits.get(f'plain-gen{n}.mp4')
        good = a is not None and (a - (b or 0)) == meta['leadIn'] and (meta['codec'] != 'aac' or a == 2112)
        ok &= good
        print(('PASS ' if good else 'FAIL ') + f"generation {n} ({meta['codec']}): the stated lead-in adds exactly {meta['leadIn']} samples to the edit list ({b} → {a})" + (', 2112 in all' if meta['codec'] == 'aac' else ', the codec\'s own start besides'))
    print('ALL PASS' if ok else 'SOME FAILED')
    sys.exit(0 if ok else 1)


if __name__ == '__main__':
    main()
