"""Shared helpers for SandBox browser checks: serves the built app plus test media
and launches the system Chrome (real Chrome build with proprietary codecs)."""
import functools, http.server, os, re, threading, urllib.parse
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
DIST = os.environ.get('SANDBOX_DIST') or os.path.join(HERE, '..', '..', 'dist')
MEDIA = os.path.join(HERE, 'media')
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
# The owner's private regression project: the newest fixture present (0.1.2, then 0.1.1, then
# 0.1.0); they use the same media and the same ids for the events the checks use.
OWNER_SBX = next((n for n in ('test 0.1.2.sbx', 'test 0.1.1.sbx', 'test.sbx') if os.path.exists(os.path.join(MEDIA, n))), 'test.sbx')
# Screenshots and rendered files go to out/.
OUT = os.path.join(HERE, 'out')
os.makedirs(OUT, exist_ok=True)
os.chdir(OUT)


class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def translate_path(self, path):
        p = urllib.parse.unquote(path.split('?')[0])
        if p.startswith('/test-media/'):
            return os.path.join(MEDIA, p[len('/test-media/'):])
        # Since 0.3.0 the editor is at /editor/ and / is the public homepage. The checks written for
        # earlier versions open / or /index.html: they get the editor (its ../assets resolve to /assets).
        if p in ('/', '/index.html') and os.path.exists(os.path.join(DIST, 'editor', 'index.html')) and not os.environ.get('SANDBOX_HOME'):
            return os.path.join(DIST, 'editor', 'index.html')
        return os.path.join(DIST, p.lstrip('/'))

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()


def serve():
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


def launch(p, width=1920, height=1080, scale=1):
    b = p.chromium.launch(executable_path=CHROME, args=[
        '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'])
    ctx = b.new_context(viewport={'width': width, 'height': height}, device_scale_factor=scale)
    page = ctx.new_page()
    logs = []
    page.on('console', lambda m: logs.append(f'{m.type}: {m.text}'))
    page.on('pageerror', lambda e: logs.append(f'pageerror: {e}'))
    return b, page, logs


IMPORT_JS = """
async (names) => {
  const files = await Promise.all(names.map(async (n) => new File([await (await fetch('/test-media/' + n)).blob()], n, { lastModified: 1700000000000 })));
  return await window.sandbox.app.importFiles(files);
}
"""


EFFECT_PARAMS = {
    'hsl': ['hue', 'saturation', 'lightness'],
    'invert': ['amount'],
    'vignette': ['outer', 'inner', 'aspect', 'center', 'rotation', 'feather', 'color', 'invert'],
}


def migrated(project):
    """A format 1 or 2 project as SandBox 0.1.3 holds it (format 3), computed independently of the
    app's own migration: every partial overlap whose earlier event's crossfadeOut and later event's
    crossfadeIn were set (format 1: the project's automatic crossfade setting) becomes an explicit
    relationship on the later event; grouped effect keys become one channel per parameter with the
    same times, curves and spans; the vignette's cx/cy become one center; text becomes the text
    generator; audio pitch defaults to 0. Nothing else changes."""
    import copy
    p = copy.deepcopy(project)
    auto = p['settings']['autoCrossfade']
    for t in p['tracks']:
        flags = {e['id']: (e.pop('crossfadeIn', auto), e.pop('crossfadeOut', auto)) for e in t['events']}
        evs = t['events']
        for i, a in enumerate(evs):
            a_end = a['start'] + a['length']
            for b in evs[i + 1:]:
                if b['start'] >= a_end:
                    break
                if b['start'] > a['start'] and b['start'] + b['length'] > a_end and flags[a['id']][1] and flags[b['id']][0]:
                    b.setdefault('crossfadeFrom', []).append(a['id'])
        for e in evs:
            if e['type'] == 'audio':
                e.setdefault('pitch', 0)
                continue
            if e['source']['kind'] == 'text':
                src = e['source']
                e['source'] = {'kind': 'generated', 'generator': 'text', 'params': {k: src[k] for k in ('text', 'font', 'size', 'color', 'bold', 'italic', 'align')}}
            for fx in e['effects']:
                def up(params):
                    if fx['kind'] == 'vignette' and 'cx' in params:
                        params = dict(params)
                        params['center'] = [params.pop('cx'), params.pop('cy')]
                    return params
                fx['params'] = up(fx['params'])
                keys = fx.pop('keys', None)
                if keys:
                    anim = {}
                    for pid in EFFECT_PARAMS[fx['kind']]:
                        anim[pid] = []
                        for k in keys:
                            key = {'time': k['time'], 'interp': k['interp'], 'value': up(k['params'])[pid]}
                            if 'span' in k:
                                key['span'] = k['span']
                            anim[pid].append(key)
                    fx['anim'] = anim
    return p


# The current project format and app version, read from the sources, so checks need no update when they change.
_SRC = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'src')
FORMAT_VERSION = int(re.search(r"export const FORMAT_VERSION = (\d+);", open(os.path.join(_SRC, 'core', 'projectFile.ts')).read()).group(1))
APP_VERSION = re.search(r"export const APP_VERSION = '([^']+)';", open(os.path.join(_SRC, 'app.ts')).read()).group(1)
