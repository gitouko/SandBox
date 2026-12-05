# Working on SandBox

Guidance for anyone, human or AI agent, changing this repository. Read [docs/architecture.md](docs/architecture.md) for design decisions and [docs/status.md](docs/status.md) for current state and next steps.

## Commands

| Command | Purpose |
|---|---|
| `npm install` | Install the exact pinned dependencies (Node.js ≥ 22.18) |
| `npm run dev` | Development server at http://localhost:5173 |
| `npm test` | Unit tests: Node's built-in runner on `tests/*.test.ts` (TypeScript runs directly through type stripping) |
| `npm run check` | Type-check the app (`tsconfig.json`) and the tests (`tests/tsconfig.json`) |
| `npm run build` | Type-check, then build the static site into `dist/` |

Browser checks:

- `tests/browser/effects.html` (open it through `npm run dev`) compares the GPU effect output with the CPU reference math.
- `tests/e2e/` holds end-to-end checks that drive the built app in real Chrome. They need Python with Playwright, ffmpeg, and a Chrome binary (`CHROME` env var, default `/usr/bin/google-chrome`). Generate media with `tests/e2e/make_media.sh`, run `npm run build`, then run `python3 tests/e2e/check_*.py`. Outputs go to `tests/e2e/out/`, which is ignored by git. These checks are not part of `npm test`.

## Rules that keep the editor correct

- **All project state lives in the immutable model** (`src/core/model.ts`) and changes only through `App.edit` (one undo step) or `App.begin`/`update`/`end` (one undo step per drag). Never mutate a project object. Unchanged tracks and events must keep their identity, because caches depend on it.
- **Time is integer ticks** (`src/core/time.ts`). Compute frame boundaries as `index × frameTicks(rate)`. Keep floats at the boundaries only: UI pixels, container seconds, WebCodecs microseconds.
- **Preview, playback and export share one path**: `engine/frame.ts` + `render/compositor.ts` for picture and `audio/mixer.ts` for sound. Don't add a separate render or mix path for one of them.
- **Effect math has two implementations**: the GLSL in `render/shaders.ts` and the reference in `core/effects.ts`. Change both together and run the effects check page.
- **Pan/Crop keyframe times are animation times** (`offset + (t − start)`), anchored to content. Split and trim must not rewrite them.
- **Decoded frames are resources.** Every `VideoSample`/`VideoFrame`/`AudioSample` must be closed by its owner. `FrameProvider` returns clones that the caller closes.
- **Project files are untrusted input.** Any new field needs validation in `core/projectFile.ts` and a test, and the format version increments for incompatible changes.
- Media is never uploaded or copied, and SandBox makes no network requests at all. Keep it that way unless the owner approves otherwise.

## Conventions

- TypeScript with `strict`, `erasableSyntaxOnly` (no enums, namespaces or parameter properties) and `.ts` import extensions. No framework: the UI is plain DOM and canvas (`src/ui/dom.ts` has the helpers).
- Comments explain why, not what. Avoid decorative banners and narration.
- Dependencies are exact-pinned. Adding or upgrading a direct dependency needs the owner's approval: see the protocol in the owner's development instructions.
- Visual identity "Graphite & Blue": tokens are in `src/styles.css` (`--bg #191b1e`, `--panel #24272b`, `--line #383d44`, `--accent #769ddc`, `--text #e5e7ea`). Use compact, functional controls with no decorative gradients or cards.

## Map

```
src/core      model, time, edit, history, pancrop, timeline (crossfades/layers), effects, projectFile
src/media     library (probe, thumbnails, peaks), frames (decode lanes, exact access)
src/audio     pcm (chunk cache), mixer, output (AudioWorklet clock)
src/render    compositor (WebGL 2), shaders, text
src/engine    frame (layer assembly), player, export
src/persist   store (IndexedDB)
src/ui        workspace, timeline, preview, eventWindow, panels, dialogs, menu, dom
tests         unit tests (*.test.ts), browser/ checks, e2e/ checks
```
