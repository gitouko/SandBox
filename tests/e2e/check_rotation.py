import subprocess
import os
from PIL import Image
from harness import *
S = 141120000
with sync_playwright() as p:
    srv = serve(); b, page, logs = launch(p)
    page.goto(f'http://127.0.0.1:{srv.server_port}/index.html'); page.wait_for_function('window.sandbox')
    for name in ['rot_m90.mp4', 'rot_180.mp4', 'rotated.mp4']:
        ids = page.evaluate(IMPORT_JS, [name])
        page.evaluate("window.sandbox.app.selectAll(); window.sandbox.app.deleteSelection(); window.sandbox.app.clearSelection()")
        page.evaluate(f"window.sandbox.app.insertAsset('{ids[0]}', 0); window.sandbox.app.clearSelection()")
        page.evaluate(f"window.sandbox.app.setPref('previewQuality', 'full'); window.sandbox.app.seek({S})"); page.wait_for_timeout(300); page.wait_for_function("!window.sandbox.app.player.stillRunning"); page.wait_for_timeout(200)
        rot = page.evaluate(f"window.sandbox.app.project.assets['{ids[0]}'].video.rotation")
        px = page.evaluate("window.sandbox.app.compositor.readPixels()"); w = page.evaluate("window.sandbox.app.compositor.canvas.width"); h = page.evaluate("window.sandbox.app.compositor.canvas.height")
        img = Image.frombytes('RGBA', (w, h), bytes(px.values()) if isinstance(px, dict) else bytes(px)).transpose(Image.FLIP_TOP_BOTTOM).convert('RGB')
        subprocess.run(['ffmpeg','-v','error','-y','-ss','1','-i',os.path.join(MEDIA, name),'-frames:v','1','ref.png'])
        ref = Image.open('ref.png').convert('RGB')
        # Crop the fitted picture from the 1920x1080 frame.
        k = min(1920 / ref.size[0], 1080 / ref.size[1]); fw, fh = round(ref.size[0]*k), round(ref.size[1]*k)
        got = img.crop(((1920-fw)//2, (1080-fh)//2, (1920-fw)//2 + fw, (1080-fh)//2 + fh)).resize(ref.size)
        diff = sum(abs(a-b) for pa, pb in zip(got.get_flattened_data(), ref.get_flattened_data()) for a, b in zip(pa, pb)) / (ref.size[0]*ref.size[1]*3)
        print(name, 'rotation', rot, 'display', ref.size, 'mean abs diff vs ffmpeg autorotate', round(diff, 2))
    b.close()
