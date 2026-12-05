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
- `tests/browser/export.html` (through `npm run dev`, after `tests/e2e/make_media.sh`) renders small projects through the real export path: success, empty regions, unequal stream lengths, unreadable media, cancel, encoder and write failures, undecodable audio and offline media, each with what reaches the destination file.
- `tests/e2e/` holds end-to-end checks that drive the built app in real Chrome. They need Python with Playwright, NumPy, ffmpeg, and a Chrome binary (`CHROME` env var, default `/usr/bin/google-chrome`). Generate media with `tests/e2e/make_media.sh`, run `npm run build`, then run `python3 tests/e2e/check_*.py`. Outputs go to `tests/e2e/out/`, which is ignored by git. These checks are not part of `npm test`.
  - `check_export.py` runs `tests/browser/export.html` through Vite.
  - `check_lifecycle.py`, `check_integrity.py`, `check_pancrop.py` and `check_owner_project.py` use the owner's private regression media (`fredcrazy.mp4`, `test.sbx`, and the 0.1.0 render saved as `baseline-test.mp4`), which must be copied into `tests/e2e/media/` by hand. That folder is ignored by git; never commit or distribute those files.
  - `check_v012.py` drives the 0.1.2 features through the real interface (format 2, keyframe view, split keys, batch effects, animated effects, track dragging, numeric fields, Event Properties, pitch keys and renders, Replace Media and looping) with the owner's project and synthetic media.
  - The owner's project is `test 0.1.1.sbx` (with its render `baseline-test 0.1.1.mp4`) or the older `test.sbx` (`baseline-test.mp4`); `harness.OWNER_SBX` picks the one present.
- `tests/bench/` holds measurements (resampling quality, mixing cost, animation evaluation, pitch accuracy and cost) run with `node tests/bench/<name>.ts`.
- `src/audio/stretch/stretch.wasm` is built from `third_party/` by `src/audio/stretch/build.sh` (Zig 0.17.1, build-time only) and committed; see [third_party/README.md](third_party/README.md). Normal builds don't need Zig.

## Rules that keep the editor correct

- **All project state lives in the immutable model** (`src/core/model.ts`) and changes only through `App.edit` (one undo step) or `App.begin`/`update`/`end` (one undo step per drag). Never mutate a project object. Unchanged tracks and events must keep their identity, because caches depend on it.
- **Time is integer ticks** (`src/core/time.ts`). Compute frame boundaries as `index × frameTicks(rate)`. Keep floats at the boundaries only: UI pixels, container seconds, WebCodecs microseconds.
- **Preview, playback and export share one path**: `engine/frame.ts` + `render/compositor.ts` for picture and `audio/mixer.ts` for sound. Don't add a separate render or mix path for one of them.
- **Effect math has two implementations**: the GLSL in `render/shaders.ts` and the reference in `core/effects.ts`. Change both together and run the effects check page.
- **Keyframe times are animation times** (`offset + (t − start)`), anchored to content, for Pan/Crop and effects alike. Animation time never wraps, even when looping media does (`mediaTime`). Split and trim must not rewrite existing keys; a split only adds a start key to the right half, by exact subdivision.
- **All keyframe math lives in `core/anim.ts`**: curves, evaluation, exact subdivision (`span`), key editing. Pan/Crop (`evalPan`, written out for speed), effects (`effectParams`), the renderer and the curve view all evaluate through it; never add another interpolation.
- **Crossfades are stored as per-event flags** (`crossfadeIn`/`crossfadeOut`) and lengths derived from overlaps. Edits that create overlaps call `stampCrossfades`; the project setting only decides new overlaps.
- **Pitched audio is processed, never played unshifted.** The mixer reads pitched events from `PitchCache` runs (worker in the browser); missing audio is silence in playback and an error in export.
- **Decoded frames are resources.** Every `VideoSample`/`VideoFrame`/`AudioSample` must be closed by its owner. `FrameProvider` returns clones that the caller closes.
- **Project files are untrusted input.** Any new field needs validation in `core/projectFile.ts` and a test, and the format version increments for incompatible changes. The current format is 2; format 1 files are migrated on load to what they meant (see the comment there) and are never rewritten just by opening them.
- **Derived media data belongs to one attachment of the media.** Thumbnails, peaks, decoders, cached frames and PCM chunks are keyed by `MediaLibrary.generation(id)` and dropped when media attaches or releases. Don't cache them elsewhere by asset id; ask the library (`thumbnail`, `waveform`) on each draw.
- **Asynchronous work checks `App.session`** after every await, and gives up if another project was opened meanwhile. Saves record the exact project object they serialize (`markSaved`); unsaved work is `project !== savedProject`.
- **Export is strict, preview is forgiving.** `buildFrame(…, strict)` turns any required picture that cannot be decoded into a `RenderError`; the preview leaves it out and retries. A render writes through the File System Access API's pending copy and commits (`close`) only after the output is finalized; on any failure it aborts, so the destination is untouched.
- **Never rebuild DOM that a gesture is running on.** The Event FX window rebuilds only when its structure changes and no history transaction or Pan/Crop gesture is open; values update in place. Gestures capture what they need when they start and end on release, cancel or lost pointer capture.
- Media is never uploaded or copied, and SandBox makes no network requests beyond loading its own files from where it is served (the page, scripts and `stretch.wasm`). Keep it that way unless the owner approves otherwise.

- **Every user-adjustable number has a typed field** next to any slider or handle (owner rule since 0.1.2): use `numberControl`/`dbField` from `ui/dom.ts`, with real units, validated parsing (empty or malformed text is no value), stepping from the exact value, Esc and pointer-cancel reverting a scrub, and one undo step per change. Categorical choices and text need no number.
- **The Pan/Crop window as approved in 0.1.1 stays**: resizable/maximizable window, large workspace with its own camera, eight handles and a rotation handle, flip-aware orientation mark, typed properties, the current source frame. Extend it; don't redesign it.

## Conventions

- TypeScript with `strict`, `erasableSyntaxOnly` (no enums, namespaces or parameter properties) and `.ts` import extensions. No framework: the UI is plain DOM and canvas (`src/ui/dom.ts` has the helpers).
- Comments explain why, not what. Avoid decorative banners and narration.
- Dependencies are exact-pinned. Adding or upgrading a direct dependency needs the owner's approval: see the protocol in the owner's development instructions.
- **Square corners everywhere** (owner requirement): no `border-radius` on application chrome, native controls included (checkboxes, sliders, progress, scrollbars are styled square in `src/styles.css`). Functional round indicators (the rotation handle) and diamond keyframe markers are fine.
- **Colors are provisional.** The tokens in `src/styles.css` (`--bg #191b1e`, `--panel #24272b`, `--line #383d44`, `--accent #769ddc`, `--text #e5e7ea`) are kept only until the owner approves a design system in a separate design phase. Don't introduce a new palette, branding or icon set; don't redesign the workspace. Use compact, functional controls with no decorative gradients or cards.

## Map

```
src/core      model, time, anim (keyframes), edit, history, pancrop, timeline (crossfades/layers), effects, projectFile
src/media     library (probe, thumbnails, peaks), frames (decode lanes, exact access)
src/audio     pcm (chunk cache), mixer, output (AudioWorklet clock), pitch (runs, worker), stretch (+ stretch/ wasm)
src/render    compositor (WebGL 2), shaders, text
src/engine    frame (layer assembly), player, export
src/persist   store (IndexedDB)
src/ui        workspace, timeline, preview, eventWindow, panCropEditor, effectEditor, keyframes, panels, dialogs, menu, dom
third_party   vendored Signalsmith Stretch and Linear (MIT), built into src/audio/stretch/stretch.wasm
tests         unit tests (*.test.ts), browser/ checks, e2e/ checks, bench/ measurements
```
