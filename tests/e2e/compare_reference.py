"""Compares SandBox's own frames and sound with VEGAS renders of the same native projects (0.2.7).

Fixtures are private: `tests/e2e/media/reference/manifest.json` (git-ignored) names them; its form is in
docs/reference-comparisons.md. Frames are drawn by the real engine (tests/browser/reference.html through
Vite in Chrome) at the render's own times and at one common size, and compared without any alignment.

  python3 tests/e2e/compare_reference.py [fixture ...] [options]
    --size=640x360     the comparison's size (VEGAS's frames are averaged down to it)
    --from=S --to=S    a part of the output, in seconds
    --step=N           every Nth frame
    --old=NAME         also measure an earlier render named in the manifest (its "renders")
    --variant=JSON     a variant of the project (see reference.ts): {"off":["track-fx"]}, {"only":[11]} ...
    --at=S,S,...       only say what makes these frames, as JSON, with both pictures side by side
    --sheet=N          a contact sheet of the N worst places
    --audio            compare the sound too     --no-video  only the sound
    --port=N           Vite's port (several comparisons may run side by side)

Writes tests/e2e/out/reference/<fixture>*.json, .jpg and .wav; prints a summary. Measures, never a pass or fail.
"""
import base64, json, os, signal, subprocess, sys, time, urllib.request
import cv2
import numpy as np
from playwright.sync_api import sync_playwright
import harness

ROOT = os.path.join(harness.HERE, '..', '..')
DIR = os.path.join(harness.MEDIA, 'reference')
OUT = os.path.join(harness.OUT, 'reference')
S = 141_120_000


def opt(name, default=None):
    return next((a.split('=', 1)[1] for a in sys.argv if a.startswith(f'--{name}=')), default)


def video(path, w, h):
    """Every frame of a video at w×h as RGB (its own range and matrix applied), one after another."""
    p = subprocess.Popen(['ffmpeg', '-v', 'error', '-i', path, '-vf', f'scale={w}:{h}:flags=area+accurate_rnd+full_chroma_int,format=rgb24', '-fps_mode', 'passthrough', '-f', 'rawvideo', '-'], stdout=subprocess.PIPE)
    while True:
        b = p.stdout.read(w * h * 3)
        if len(b) < w * h * 3:
            break
        yield np.frombuffer(b, np.uint8).reshape(h, w, 3)


def luma(f):
    return f.astype(np.float32) @ np.array([0.2126, 0.7152, 0.0722], np.float32)


def extent(y):
    """The box of what is not black (over 24 of 255), in parts of the frame: how much of it the picture covers."""
    xs, ys = np.where((y > 24).mean(0) > 0.02)[0], np.where((y > 24).mean(1) > 0.02)[0]
    if not len(xs) or not len(ys):
        return [0, 0, 0, 0]
    h, w = y.shape
    return [round(float(v), 3) for v in (xs[0] / w, ys[0] / h, (xs[-1] + 1) / w, (ys[-1] + 1) / h)]


def measure(a, b):
    """b (SandBox) against a (VEGAS): luma PSNR, structural similarity, mean level and the covered box of each."""
    ya, yb = luma(a), luma(b)
    mse = float(((ya - yb) ** 2).mean())
    c1, c2 = 6.5025, 58.5225
    g = lambda x: cv2.GaussianBlur(x, (11, 11), 1.5)
    ma, mb = g(ya), g(yb)
    va, vb, cov = g(ya * ya) - ma * ma, g(yb * yb) - mb * mb, g(ya * yb) - ma * mb
    ssim = float((((2 * ma * mb + c1) * (2 * cov + c2)) / ((ma * ma + mb * mb + c1) * (va + vb + c2))).mean())
    return {'psnr': round(99.0 if mse < 1e-9 else 10 * np.log10(65025 / mse), 2), 'ssim': round(ssim, 4), 'mae': round(float(np.abs(a.astype(np.int16) - b).mean()), 2),
            'level': [round(float(ya.mean()), 1), round(float(yb.mean()), 1)], 'extent': [extent(ya), extent(yb)],
            'rgb': [round(float(v), 1) for v in (b.astype(np.float32) - a).mean((0, 1))]}


def summary(rows):
    p = np.array([r['psnr'] for r in rows])
    return {'frames': len(rows), 'mean': round(float(p.mean()), 2), 'median': round(float(np.median(p)), 2), 'p10': round(float(np.percentile(p, 10)), 2),
            'under15': int((p < 15).sum()), 'over30': int((p >= 30).sum()), 'ssim': round(float(np.median([r['ssim'] for r in rows])), 4)}


def intervals(rows, rate, limit=18):
    """Runs of frames under `limit` dB, joined over gaps of 3 frames: where to look."""
    out = []
    for r in rows:
        if r['psnr'] >= limit:
            continue
        if out and r['n'] - out[-1][1] <= 3 * max(1, rows[1]['n'] - rows[0]['n'] if len(rows) > 1 else 1):
            out[-1][1] = r['n']; out[-1][2].append(r['psnr'])
        else:
            out.append([r['n'], r['n'], [r['psnr']]])
    t = lambda n: round(n * rate[1] / rate[0], 3)
    return [{'from': t(a), 'to': t(b + 1), 'frames': len(p), 'median': round(float(np.median(p)), 2)} for a, b, p in out]


def sound(path, rate, trim=0):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-ac', '2', '-ar', str(rate), '-f', 'f32le', '-'], capture_output=True).stdout
    return np.frombuffer(raw, np.float32).reshape(-1, 2).T[:, trim:]


def db(x):
    return round(float(20 * np.log10(max(1e-9, np.sqrt((x ** 2).mean())))), 2)


def lagged(x, y, reach):
    """(how far y comes after x in samples, the correlation there), by FFT."""
    n = min(len(x), len(y))
    x, y = x[:n] - x[:n].mean(), y[:n] - y[:n].mean()
    m = 1 << (2 * n - 1).bit_length()
    c = np.fft.irfft(np.conj(np.fft.rfft(x, m)) * np.fft.rfft(y, m), m)
    c = np.concatenate([c[-reach:], c[:reach + 1]]) / (np.linalg.norm(x) * np.linalg.norm(y) + 1e-12)
    k = int(np.argmax(c))
    return k - reach, round(float(c[k]), 4)


def spectrum(x, rate):
    """Levels in third octaves, dB, over the whole sound."""
    n = 8192
    w = np.hanning(n)
    power = np.mean([np.abs(np.fft.rfft(x[i:i + n] * w)) ** 2 for i in range(0, len(x) - n, n // 2)], 0)
    f = np.fft.rfftfreq(n, 1 / rate)
    return {round(c): round(float(10 * np.log10(power[(f >= c / 2 ** (1 / 6)) & (f < c * 2 ** (1 / 6))].sum() + 1e-12)), 1) for c in 1000 * 2.0 ** (np.arange(-12, 14) / 3)}


def compare_sound(v, s, rate, lead):
    """SandBox's sound against VEGAS's: as they are; with VEGAS's encoder silence taken out (`lead` samples of its
    file, the manifest's "lead": its AAC files do not state it); and with the lag the correlation finds. None of
    this is ever applied to the project."""
    r = {'lead': lead}
    n = min(v.shape[1], s.shape[1])
    for ch, name in enumerate(('left', 'right')):
        a, b = v[ch, :n], s[ch, :n]
        lag, c = lagged(a, b, 6000)
        r[name] = {'rms': [db(a), db(b)], 'peak': [round(float(np.abs(a).max()), 3), round(float(np.abs(b).max()), 3)], 'unshifted': round(float(np.corrcoef(a, b)[0, 1]), 4), 'aligned': round(float(np.corrcoef(a[lead:], b[:n - lead])[0, 1]), 4), 'lag': lag, 'lagMs': round(lag * 1000 / rate, 2), 'correlation': c}
    sa, sb = spectrum(v[0, :n], rate), spectrum(s[0, :n], rate)
    r['thirds'] = {k: round(sb[k] - sa[k], 1) for k in sa}
    # Second by second, without the encoder's silence: where the sound differs.
    a, b = v[0, lead:], s[0]
    m = min(len(a), len(b)) // rate
    r['seconds'] = [{'t': k, 'rms': [db(a[k * rate:(k + 1) * rate]), db(b[k * rate:(k + 1) * rate])], 'correlation': round(float(np.nan_to_num(np.corrcoef(a[k * rate:(k + 1) * rate], b[k * rate:(k + 1) * rate])[0, 1])), 3)} for k in range(m)]
    return r


def label(img, text):
    cv2.rectangle(img, (0, 0), (9 * len(text) + 6, 18), (0, 0, 0), -1)
    cv2.putText(img, text, (4, 14), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (0, 255, 255), 1, cv2.LINE_AA)
    return img


class Page:
    def __init__(self, port):
        self.vite = subprocess.Popen(['npx', 'vite', '--port', str(port), '--strictPort'], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
        local = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        for _ in range(300):
            try:
                local.open(f'http://localhost:{port}/'); break
            except Exception:
                time.sleep(0.2)
        self.pw = sync_playwright().start()
        self.browser, self.page, self.logs = harness.launch(self.pw)
        self.page.set_default_timeout(3_600_000)
        self.page.goto(f'http://localhost:{port}/tests/browser/reference.html')
        self.page.wait_for_function('!!window.reference')

    def call(self, name, *args):
        return self.page.evaluate('([n, a]) => window.reference[n](...a)', [name, list(args)])

    def frames(self, n0, count, rate, w, h, variant):
        raw = base64.b64decode(self.call('frames', n0, count, {'num': rate[0], 'den': rate[1]}, w, h, variant))
        return np.frombuffer(raw, np.uint8).reshape(count, h, w, 3)

    def close(self):
        try:
            self.browser.close(); self.pw.stop()
        finally:
            os.killpg(self.vite.pid, signal.SIGTERM)


def main():
    os.makedirs(OUT, exist_ok=True)
    manifest = json.load(open(os.path.join(DIR, 'manifest.json')))
    names = [a for a in sys.argv[1:] if not a.startswith('--')] or list(manifest)
    w, h = (int(v) for v in opt('size', '640x360').split('x'))
    variant = json.loads(opt('variant', '{}'))
    tag = opt('tag', '')
    page = Page(int(opt('port', '5197')))
    try:
        for name in names:
            fx = manifest[name]
            rate, target = fx['rate'], os.path.join(DIR, fx['vegas'])
            t0 = time.time()
            about = page.call('open', f"/tests/e2e/media/{fx['project']}", f"/tests/e2e/media/{fx['clip']}", fx.get('loop', True), fx.get('clipLead'))
            if opt('at'):
                for s in opt('at').split(','):
                    n = round(float(s) * rate[0] / rate[1])
                    print(json.dumps({'t': float(s), 'frame': n, 'from the bottom': page.call('at', round(n * S * rate[1] / rate[0]))}, indent=1))
                    a = next(f for i, f in enumerate(video(target, w, h)) if i == n)
                    b = page.frames(n, 1, rate, w, h, variant)[0]
                    print(measure(a, b))
                    cv2.imwrite(os.path.join(OUT, f'{name}{tag} at {s}.jpg'), cv2.cvtColor(np.hstack([a, b]), cv2.COLOR_RGB2BGR), [1, 92])
                continue
            report = {'fixture': name, 'project': fx['project'], 'clip': fx['clip'], 'vegas': fx['vegas'], 'size': [w, h], 'rate': rate, 'variant': variant, 'about': about}
            if '--no-video' not in sys.argv:
                lo, hi, step = round(float(opt('from', '0')) * rate[0] / rate[1]), opt('to'), int(opt('step', '1'))
                hi = round(float(hi) * rate[0] / rate[1]) if hi else 1 << 30
                old = video(os.path.join(DIR, fx['renders'][opt('old')]['file']), w, h) if opt('old') else None
                every = fx['renders'][opt('old')].get('every', 1) if opt('old') else 1
                rows, olds, thumbs, batch = [], [], [], []
                def flush():
                    if not batch:
                        return
                    if step == 1:
                        got = page.frames(batch[0][0], len(batch), rate, w, h, variant)
                    else:
                        got = [page.frames(n, 1, rate, w, h, variant)[0] for n, _ in batch]
                    for (n, a), b in zip(batch, got):
                        rows.append({'n': n, 't': round(n * rate[1] / rate[0], 4), **measure(a, b)})
                        thumbs.append((cv2.resize(a, (320, 180), interpolation=cv2.INTER_AREA), cv2.resize(b, (320, 180), interpolation=cv2.INTER_AREA)))
                    batch.clear()
                for n, a in enumerate(video(target, w, h)):
                    if old is not None:
                        o = next(old, None)
                        for _ in range(every - 1):
                            next(old, None)
                        if o is not None and lo <= n < hi and (n - lo) % step == 0:
                            olds.append({'n': n, **measure(a, o)})
                    if n < lo or (n - lo) % step:
                        continue
                    if n >= hi:
                        break
                    batch.append((n, a))
                    if len(batch) == 8:
                        flush()
                flush()
                report['summary'] = summary(rows)
                if olds:
                    report['old'] = {'render': opt('old'), **summary(olds)}
                report['low'] = intervals(rows, rate)
                report['rows'] = rows
                k = int(opt('sheet', '24'))
                chosen = []
                for i in sorted(range(len(rows)), key=lambda i: rows[i]['psnr']):
                    if all(abs(i - j) > max(2, len(rows) // (3 * k)) for j in chosen):
                        chosen.append(i)
                    if len(chosen) == k:
                        break
                for title, picks in (('worst', sorted(chosen)), ('even', [round(i * (len(rows) - 1) / max(1, k - 1)) for i in range(k)])):
                    cells = [label(cv2.cvtColor(np.hstack(thumbs[i]), cv2.COLOR_RGB2BGR).copy(), f"{rows[i]['t']:.2f}s  {rows[i]['psnr']:.1f} dB") for i in picks]
                    while len(cells) % 3:
                        cells.append(np.zeros_like(cells[0]))
                    cv2.imwrite(os.path.join(OUT, f'{name}{tag} {title}.jpg'), np.vstack([np.hstack(cells[i:i + 3]) for i in range(0, len(cells), 3)]), [1, 82])
                print(f"{name}: {json.dumps(report['summary'])}" + (f"\n  {opt('old')}: {json.dumps(summary(olds))}" if olds else ''))
                for x in sorted(report['low'], key=lambda x: -x['frames'])[:12]:
                    print('   low', json.dumps(x))
            if '--audio' in sys.argv or '--no-video' in sys.argv:
                got = page.call('sound', variant)
                s = np.frombuffer(base64.b64decode(got['data']), np.float32).reshape(2, -1)
                v = sound(target, got['rate'])
                report['sound'] = compare_sound(v, s, got['rate'], round(fx.get('lead', 0) * got['rate'] / fx.get('audioRate', got['rate'])))
                np.save(os.path.join(OUT, f'{name}{tag} sound.npy'), s)
                for ch in ('left', 'right'):
                    print(f"{name} {ch}: {json.dumps(report['sound'][ch])}")
                print('   thirds (SandBox − VEGAS, dB):', json.dumps(report['sound']['thirds']))
                print('   by second:', ' '.join(f"{x['t']}:{x['correlation']}/{x['rms'][1] - x['rms'][0]:+.1f}" for x in report['sound']['seconds']))
            json.dump(report, open(os.path.join(OUT, f'{name}{tag}.json'), 'w'), indent=1)
            print(f'   ({time.time() - t0:.0f} s)')
        for e in page.logs:
            if 'error' in e.lower():
                print('log:', e[:300])
    finally:
        page.close()


if __name__ == '__main__':
    main()
