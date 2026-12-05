"""Shared helpers for SandBox browser checks: serves the built app plus test media
and launches the system Chrome (real Chrome build with proprietary codecs)."""
import functools, http.server, os, threading
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
DIST = os.path.join(HERE, '..', '..', 'dist')
MEDIA = os.path.join(HERE, 'media')
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
# Screenshots and rendered files go to out/.
OUT = os.path.join(HERE, 'out')
os.makedirs(OUT, exist_ok=True)
os.chdir(OUT)


class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def translate_path(self, path):
        p = path.split('?')[0]
        if p.startswith('/test-media/'):
            return os.path.join(MEDIA, p[len('/test-media/'):])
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
