"""Performance measurements for 0.2.6 (not pass/fail: the numbers depend on the machine; a VM
without a GPU renders WebGL in software, so GPU-bound figures say little about a real GPU).

Video: the paused redraw of a 1280×720 clip in a 1920×1080 project (request to the end of a
read-back, median of 10) at the preview's Auto size and at Full, for every 0.2.6 effect with its
named preset and for the effects 0.2.5 made faster.
Audio: the first sound after a deep seek with Master FX that remember 34 s. (Whole projects:
measure_v022.py with SANDBOX_DIST for the other build.)
With --old=<dist of 0.2.5> what both versions have is measured there too.

On a machine with a GPU, set SANDBOX_GPU=1: Chrome then runs with its own GL instead of software GL
(and shows a window). The renderer Chrome reports is written with the figures.

Usage: python3 tests/e2e/measure_v026.py [--old=DIR]   (after npm run build); writes out/measure_v026.json
"""
import json, os, subprocess, sys
from playwright.sync_api import sync_playwright
import harness
import measure_v024 as m
import measure_v025 as v

OLD = v.OLD
S = v.S
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
# Both versions have these kinds, drawn alike.
SHARED = ['gaussian-blur', 'glow', 'unsharp-mask', 'deform-2', 'picture-in-picture', 'newsprint', 'starburst-2', 'light-rays-2', 'soft-contrast-2']
PRESETS = """import { VIDEO_026 } from './src/core/components026.ts';
console.log(JSON.stringify(VIDEO_026.map((e) => [e.kind, (e.presets[1] ?? e.presets[0])?.params ?? {}])));"""
# Effects without presets of their own, at settings that make them work.
EXTRA = {'tv-simulator-3': {'apertureGrill': 0.5, 'static': 0.3, 'lineSync': 0.3, 'phosphorescence': 0.5}, 'levels-2': {'gamma': 1.4}, 'color-corrector-2': {'midMagnitude': 0.5}, 'sharpen-2': {'amount': 0.5}, 'chroma-keyer-2': {'blur': 0.5}, 'swirl-2': {'amount': 0.5}, 'pinch-punch-2': {'amount': 0.5}, 'spherize-2': {'amount': 0.8}}


def main():
    presets = json.loads(subprocess.run(['node', '--input-type=module-typescript', '-e', PRESETS], cwd=ROOT, capture_output=True, text=True, check=True).stdout)
    new = [k for k, _ in presets]
    v.PARAMS.update({k: {**q, **EXTRA.get(k, {})} for k, q in presets})
    srv = harness.serve()
    result = {}
    with sync_playwright() as p:
        for name, dist in [('0.2.6', None)] + ([('0.2.5', OLD)] if OLD else []):
            if dist:
                harness.DIST = dist
            b, page = v.launch(p)
            page.goto(f'http://127.0.0.1:{srv.server_port}/index.html')
            page.wait_for_function('!!window.sandbox')
            gl = page.evaluate("() => { const g = document.createElement('canvas').getContext('webgl2'); const e = g.getExtension('WEBGL_debug_renderer_info'); return e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : g.getParameter(g.RENDERER); }")
            r = {'renderer': gl, 'video': v.measure(page, SHARED if dist else SHARED + new)}
            page.evaluate("() => window.sandbox.app.newProject()")
            r['audio'] = v.audio(page)
            result[name] = r
            print(json.dumps({name: r}, indent=1), flush=True)
            b.close()
    with open(os.path.join(harness.OUT, 'measure_v026.json'), 'w') as f:
        f.write(json.dumps(result, indent=1))


if __name__ == '__main__':
    main()
