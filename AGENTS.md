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

- `tests/browser/effects.html` (open it through `npm run dev`) compares the GPU output with the CPU reference math: effects (after and before Pan/Crop, and that their order matters), generators and transitions (entrance and exit).
- `tests/browser/export.html` (through `npm run dev`, after `tests/e2e/make_media.sh`) renders small projects through the real export path: success, empty regions, unequal stream lengths, unreadable media, cancel, encoder and write failures, undecodable audio and offline media, each with what reaches the destination file.
- `tests/e2e/` holds end-to-end checks that drive the built app in real Chrome. They need Python with Playwright, NumPy, ffmpeg, and a Chrome binary (`CHROME` env var, default `/usr/bin/google-chrome`). Generate media with `tests/e2e/make_media.sh`, run `npm run build`, then run `python3 tests/e2e/check_*.py`. Outputs go to `tests/e2e/out/`, which is ignored by git. These checks are not part of `npm test`.
  - `check_export.py` runs `tests/browser/export.html` through Vite.
  - `check_lifecycle.py`, `check_integrity.py`, `check_pancrop.py` and `check_owner_project.py` use the owner's private regression media (`fredcrazy.mp4`, the owner's project and its render, below; for `check_legacy.py` also `funny rage 2020 480p.mp4` and `baseline-test 0.1.2 replaced.mp4`), which must be copied into `tests/e2e/media/` by hand. That folder is ignored by git; never commit or distribute those files.
  - `check_v012.py` drives the 0.1.2 features through the real interface (keyframe view, split keys, batch effects, animated effects, track dragging, numeric fields, Event Properties, pitch keys and renders, Replace Media and looping) with the owner's project and synthetic media.
  - `check_v013.py` drives the 0.1.3 features through the real interface: format 3 with the time selection, chain reordering around Pan/Crop (drag, keys, Esc, undo, pixels), the parameter hierarchy, the organizers (search, favorites, presets by drag and double-click, Pitch Shift), the generators, a transition dropped on a cut (overlap, linked audio, dialog, pixels), time selection and loop playback, and selected-region renders compared with the full render.
  - `check_legacy.py [0.1.2 build]` compares this build with a 0.1.2 build (`git worktree` or archive of `2abc6cb`, `npm ci && npm run build`) on the owner's projects: every preview frame exactly, full renders (pictures and audio), and the owner's Replace Media case against `baseline-test 0.1.2 replaced.mp4`.
  - `check_format1.py [0.1.1 build]` makes format 1 projects with a 0.1.1 build (`21b29a8`) from synthetic media (overlaps including a four-event case, text, static effects, Linear/Hold Pan/Crop, the crossfade setting on and off) and compares 0.1.1's preview and renders with this build's after migration.
  - `measure_perf.py` and `measure_pitch_seek.py` are measurements, not checks: render and draw times (with a 0.1.2 build for comparison), effect order, transitions, generators and the keyframe hierarchy; and how long playback waits for pitched audio after seeking deep into a long pitched event, and whether loop playback reuses processed audio.
  - The owner's project is `test 0.1.2.sbx` (render `baseline-test 0.1.2.mp4`), or the older `test 0.1.1.sbx` (`baseline-test 0.1.1.mp4`) or `test.sbx` (`baseline-test.mp4`); `harness.OWNER_SBX` picks the newest present. `harness.migrated` is an independent Python implementation of the format 1/2 → 3 migration that the checks compare the app against.
- `tests/bench/` holds measurements (resampling quality, mixing cost, animation evaluation, pitch accuracy and cost) run with `node tests/bench/<name>.ts`.
- `src/audio/stretch/stretch.wasm` is built from `third_party/` by `src/audio/stretch/build.sh` (Zig 0.17.1, build-time only) and committed; see [third_party/README.md](third_party/README.md). Normal builds don't need Zig.

## Rules that keep the editor correct

- **All project state lives in the immutable model** (`src/core/model.ts`) and changes only through `App.edit` (one undo step) or `App.begin`/`update`/`end` (one undo step per drag). Never mutate a project object. Unchanged tracks and events must keep their identity, because caches depend on it.
- **Time is integer ticks** (`src/core/time.ts`). Compute frame boundaries as `index × frameTicks(rate)`. Keep floats at the boundaries only: UI pixels, container seconds, WebCodecs microseconds.
- **Preview, playback and export share one path**: `engine/frame.ts` + `render/compositor.ts` for picture and `audio/mixer.ts` for sound. Don't add a separate render or mix path for one of them.
- **Effect math has two implementations**: the GLSL in `render/shaders.ts` and the reference in `core/effects.ts`. Change both together and run the effects check page.
- **Keyframe times are animation times** (`offset + (t − start)`), anchored to content, for Pan/Crop and effects alike. Animation time never wraps, even when looping media does (`mediaTime`). Split and trim must not rewrite existing keys; a split only adds a start key to the right half, by exact subdivision.
- **All keyframe math lives in `core/anim.ts`**: curves, evaluation, exact subdivision (`span`), key editing. Pan/Crop (`evalPan`, written out for speed), effect and generator parameters (`core/params.ts`), the renderer and the curve view all evaluate through it; never add another interpolation. The six interpolations are the set: no Bézier.
- **Parameters are defined once** (`ParamDef` lists in `EFFECT_INFO`, `TRANSITION_INFO`, `GENERATOR_INFO`) and drive validation, sanitizing, the controls, the hierarchy rows and the curves. Each parameter is animated on its own channel (`anim[id]`); write at the cursor with `writeParamsAt`, which touches only the parameters that changed. Never store all parameters per key again.
- **Components have stable ids** (`core/components.ts`) separate from their display names; files and code refer to ids. A new component is a definition plus CPU reference math plus GLSL, checked together in `tests/browser/effects.html`.
- **Pan/Crop is a chain item.** `panCropIndex` (effects before Pan/Crop) is part of the chain order; reorder with `moveChainItem`, remove effects with `removeEffect` (keeps Pan/Crop's place). Effects before Pan/Crop process the upright source in source pixels; effects after it, the placed frame.
- **Crossfades are relationships** (`crossfadeFrom` on the later event of a partial overlap) with lengths derived from overlaps. Edits that create overlaps call `stampCrossfades`; the project setting only decides new overlaps. Splits, deletes and duplicates keep the relationships consistent (see `edit.ts`).
- **Transitions belong to edges.** A video event owns its fade-in (crossfades and entrance fade, `transition`) and its exit fade (`fadeOut`, `transitionOut`); the fade-in mixes from the track picture below to the event. A linear Dissolve fade-in alone must keep the legacy single-draw path, which keeps older projects bit-identical (`check_legacy.py`).
- **Generated media is a source**, not a special layer: Pan/Crop, effects, transitions and opacity apply, and its texture comes from the compositor's GENERATE pass (or Canvas 2D for text).
- **The time selection is session information**, not project state: no undo entries, saved in the file's `session`, never affecting rendering except when the user renders the selection. Region renders evaluate project time and rebase output timestamps; never re-time the project to render a part of it.
- **Pitched audio is processed, never played unshifted.** The mixer reads pitched events from `PitchCache` runs (worker in the browser); missing audio is silence in playback and an error in export.
- **Decoded frames are resources.** Every `VideoSample`/`VideoFrame`/`AudioSample` must be closed by its owner. `FrameProvider` returns clones that the caller closes.
- **Project files are untrusted input and data only.** Any new field needs validation in `core/projectFile.ts` and a test, and the format version increments for incompatible changes. The current format is 3; formats 1 and 2 are migrated on load to what they meant (see the comment there), are never rewritten just by opening them, and saving over them asks first. A `.sbx` file must never contain scripts, shaders or other executable content; component kinds are names of built-in components.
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
src/core      model, time, anim (keyframes), params (definitions, channels), edit, history, pancrop, timeline (crossfades, transitions, layers),
              effects, transitions, generators, components (catalog), projectFile
src/media     library (probe, thumbnails, peaks), frames (decode lanes, exact access)
src/audio     pcm (chunk cache), mixer, output (AudioWorklet clock), pitch (runs, worker), stretch (+ stretch/ wasm)
src/render    compositor (WebGL 2), shaders, text
src/engine    frame (layer assembly), player, export
src/persist   store (IndexedDB)
src/ui        workspace, timeline, preview, organizer, eventWindow, panCropEditor, effectEditor, keyframes (hierarchy), params (controls, rows),
              panels, dialogs, menu, dom
third_party   vendored Signalsmith Stretch and Linear (MIT), built into src/audio/stretch/stretch.wasm
tests         unit tests (*.test.ts), browser/ checks, e2e/ checks, bench/ measurements
docs          architecture, status, roadmap
```
