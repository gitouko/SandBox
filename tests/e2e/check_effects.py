"""Runs tests/browser/effects.html (GPU effects against the CPU reference math) through the
Vite dev server in real Chrome and prints its table."""
import os, subprocess, sys, time, urllib.request
from playwright.sync_api import sync_playwright
from harness import launch

NO_PROXY = urllib.request.build_opener(urllib.request.ProxyHandler({}))
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
PORT = 5198
vite = subprocess.Popen(['npx', 'vite', '--port', str(PORT), '--strictPort'], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
try:
    for _ in range(100):
        try:
            NO_PROXY.open(f'http://localhost:{PORT}/'); break
        except Exception:
            time.sleep(0.2)
    with sync_playwright() as p:
        b, page, logs = launch(p)
        only = next((a.split('=', 1)[1] for a in sys.argv if a.startswith('--only=')), '')
        page.goto(f'http://localhost:{PORT}/tests/browser/effects.html?only={only}', wait_until='commit')
        try:
            page.wait_for_function("document.title === 'PASS' || document.title === 'FAIL'", timeout=1_500_000)
        except Exception:
            print('\n'.join(logs[-8:]))
            raise
        print(page.inner_text('#out'))
        ok = page.title() == 'PASS'
        print('PASS GPU effects match the reference' if ok else 'FAIL GPU effects differ from the reference')
        b.close()
finally:
    os.killpg(vite.pid, 15)
sys.exit(0 if ok else 1)
