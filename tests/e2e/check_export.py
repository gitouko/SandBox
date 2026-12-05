"""Runs tests/browser/export.html (export success, failure, cancel and cleanup
scenarios) through the Vite dev server in real Chrome."""
import json, os, signal, subprocess, sys, time, urllib.request

# The dev server is local: bypass any HTTP proxy configured in the environment.
NO_PROXY = urllib.request.build_opener(urllib.request.ProxyHandler({}))
from playwright.sync_api import sync_playwright
from harness import launch

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
PORT = 5199
vite = subprocess.Popen(['npx', 'vite', '--port', str(PORT), '--strictPort'], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
try:
    for _ in range(100):
        try:
            NO_PROXY.open(f'http://localhost:{PORT}/'); break
        except Exception:
            time.sleep(0.2)
    with sync_playwright() as p:
        b, page, logs = launch(p)
        stacks = []
        page.on('pageerror', lambda e: stacks.append(e.stack or str(e)))
        page.goto(f'http://localhost:{PORT}/tests/browser/export.html')
        page.wait_for_function('window.done === true', timeout=300_000)
        results = page.evaluate('window.results')
        for r in results:
            print(('PASS ' if r['pass'] else 'FAIL ') + r['name'] + ' — ' + r['detail'])
        # Mediabunny rethrows read failures of its prefetch workers on purpose; those come from
        # the simulated unreadable file and are expected. Anything else is a failure.
        simulated = [x for x in stacks if x.startswith('The requested file could not be read.')]
        stacks = [x for x in stacks if x not in simulated]
        if simulated: print(f'({len(simulated)} uncaught prefetch read errors from the simulated unreadable file)')
        if stacks: print(f'{len(stacks)} uncaught errors, first:\n{stacks[0]}')
        b.close()
        sys.exit(0 if all(r['pass'] for r in results) and not stacks else 1)
finally:
    # npx starts Vite as a child process: stop the whole group.
    os.killpg(vite.pid, signal.SIGTERM)
