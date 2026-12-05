# SandBox architecture

This document explains how SandBox is put together and records the decisions that the code alone does not make obvious. For commands and conventions, see [AGENTS.md](../AGENTS.md). For verification evidence and open work, see [status.md](status.md).

## Layers

| Folder | Responsibility | Runs in |
|---|---|---|
| `src/core` | Authoritative model and pure logic: time, project, edits, history, Pan/Crop, crossfades/layering, effect reference math, `.sbx` format | Browser and Node (unit-tested) |
| `src/media` | File probing, thumbnails, waveform peaks, decoded video frames | Browser |
| `src/audio` | Chunked PCM cache, the mixer, real-time output (AudioWorklet) | Browser |
| `src/render` | WebGL 2 compositor, shaders, text rasterization | Browser |
| `src/engine` | Frame assembly shared by preview and export, playback, export | Browser |
| `src/persist` | IndexedDB autosave, file handles, preferences | Browser |
| `src/ui` | Workspace, timeline, preview, panels, dialogs | Browser |
| `src/app.ts` | Controller: owns history, selection, media, player; all edits go through it | Browser |

`src/core` imports nothing from the other folders. The preview, playback and export all render through `engine/frame.ts` → `render/compositor.ts`, and both playback and export mix sound with `audio/mixer.ts`, so all three produce the same result.

## Project model and editing

- The project is an **immutable tree of plain JSON objects** (`core/model.ts`). Every edit returns a new project that shares all unchanged tracks, events and assets with the previous one. As a result:
  - undo/redo is a list of snapshots (`core/history.ts`), each costing one reference;
  - derived data such as crossfade lengths and range indexes is cached per track object (`WeakMap`) and invalidates itself when an edit replaces the track.
- Edits are pure functions in `core/edit.ts`. Operations on events include every member of each event's group, so linked audio and video stay in sync. Trim and move use **one common clamped delta** for the whole group.
- **Interactive drags are one undo step.** The UI calls `begin`, then `update(state recomputed from the drag's start state)` on each pointer move, then `end`. Undo is unavailable while a transaction is open.
- Events never copy or modify media. An event is `start`, `length` and `offset` (the source time at its start) plus its settings.

## Time

- **141,120,000 ticks per second** (2⁹·3²·5⁴·7²), held in plain JS numbers. Every common frame rate (23.976–240, NTSC included) and every sample rate from 8 to 192 kHz has a whole number of ticks per frame or sample. The safe-integer range is ±738 days.
- Frame math is `index × frameTicks(rate)`. Never compute `index × den × TICKS_PER_SECOND`: that leaves the safe-integer range after about 35 minutes of NTSC frames.
- Intervals are half-open. Seconds from container parsers become ticks by rounding to the nearest tick, which is exact for frame and sample boundaries. WebCodecs microsecond timestamps are never treated as authoritative.
- Projects may only use exactly representable frame rates (`PROJECT_RATES`). Sources can have any rate, including variable frame rate: at any time a source shows its last frame whose timestamp is at or before that time.
- Off-grid cases: 384 kHz audio and ffmpeg's 15360/12288 timescales don't divide evenly. The worst error is half a tick (3.5 ns), which is irrelevant because frames are looked up by "last frame at or before".

## Pan/Crop and direct manipulation (`core/pancrop.ts`)

- The authoritative state per keyframe is a **box in source pixels** (center, size, clockwise rotation), plus an **edge crop** (fractions of the source) and **flip flags**. With *Maintain aspect ratio* the box is fitted inside the frame and the rest is letterboxed; without it the box is stretched to fill the frame. This follows VEGAS's Pan/Crop concept: the box is the part of the source that is sampled.
- Direct manipulation in the preview uses an **object transform** derived from the same state: where the source's center lands, its scale and its visible rotation. `fromObject` converts back, and round-trips are exact (unit-tested). With the aspect maintained, a manipulated box normally takes the frame's aspect so the picture can move freely. A box of another aspect is letterboxed (the frame shows only its footprint), and that letterbox is preserved (unit-tested):
  - at rotations that are multiples of 90°, the box's edges run along the source axes, so the footprint moves into the edge crop and the cropped picture moves as a whole;
  - at other angles, when the box covers the whole visible source, the letterbox hides nothing and is dropped without any visible change;
  - otherwise an axis-aligned crop cannot express a rotated footprint, so the box keeps its shape: the letterbox window stays put while the picture moves, scales and turns inside it. Moving the window too would need a new per-keyframe mask in the project format, which is an owner decision.
- The default box is the smallest box with the frame's aspect that contains the whole source. That is exactly the identity when the source and frame sizes match, and otherwise fits the picture with transparent bars.
- **Deliberate differences from VEGAS/BananaV:**
  - Flips are on/off flags that switch at their keyframe. VEGAS and BananaV store a flip as a negative box width, which interpolates through zero width.
  - Keyframe times are anchored to the *content* (`animation time = offset + (t − start)`) rather than to the event's left edge. Splits and trims therefore preserve animation alignment with no rewriting, and extending a trimmed event brings its keyframes back.
  - Interpolation is linear or hold only. There is no pivot spline or smoothness.
- Keyframe activation rule: a single keyframe is a static transform and is edited wherever the cursor is. Animation starts only when the user adds a keyframe. After that, an edit modifies the keyframe at the cursor or creates one there.

### The Pan/Crop workspace (`ui/panCropEditor.ts`)

- The workspace shows the decoded source frame at the cursor (its own exact-access channel, so it never supersedes the preview; skipped during playback), the box with eight resize handles, a separate rotation handle, the center (the rotation pivot), an "F" that turns and mirrors with the box to show which corner becomes the output's top left, the edge crop, the letterbox extent and an optional grid in source pixels.
- The **camera** (zoom, pan) is view state: wheel zooms about the pointer, dragging outside the box (or with the middle button or Space) pans, Fit frames the source and the whole box, including off-center and rotated boxes. None of it touches the project.
- **Gestures** capture the event, the animation time, the starting state and the screen-to-source mapping at pointer down and compute every update from those, so neither the box changing size nor a re-render nor a selection change alters the gesture. Each gesture is one undo step; Esc or pointer cancel reverts it; a lost pointer capture keeps what was done.
- Resizing works in the box's own axes: from the center by default (Alt inverts), the aspect locked by the "Lock box aspect" preference (Shift inverts). Sizes stop at one source pixel; handles do not cross over, since flipping is a separate setting. Moving can be limited to X or Y (Shift picks the dominant axis) and snaps the box to the source's edges and center.
- The DOM is built once per event and updated in place; the Event FX window (`ui/floatingWindow.ts`) is movable, resizable from every edge, maximizable, remembered between sessions and kept reachable when the viewport shrinks.

## Crossfades and stacking (`core/timeline.ts`)

- Crossfades are **derived from overlaps, never stored**, so removing an overlap removes its crossfade, and trims and moves update them automatically.
- On one track, events stack in start order (later on top; equal starts keep their list order). When a later event *partially* overlaps an earlier one, the overlap is a crossfade:
  - picture: `below·(1−u) + incoming·u`, a linear dissolve;
  - sound: equal-power gains (`sin`/`cos`).
- Contained or same-start events don't crossfade; they draw on top. With several overlaps, each event's fade-in is its longest partial overlap with an earlier event, and the dissolves nest in start order.
- With automatic crossfades off (a project setting, so renders stay reproducible), overlaps stack and overlapping audio sums. Unlike VEGAS, which only affects new overlaps, the toggle applies to every overlap in the project. VEGAS stores fades on events when an overlap is created; doing the same needs per-overlap state in the `.sbx` format (see status.md for the options).
- Within a dissolve, an incoming event's transparent areas (letterbox bars) fade the outgoing event toward transparency as well. That is what a crossfade means; covering is different.

## Rendering (`render/`)

- Order: **source → Pan/Crop placement → event effects (chain order) → event opacity → within-track over/dissolve → track opacity → over lower tracks → over black.** Upper tracks draw in front of lower ones.
- Effects run after placement, in frame space, so a vignette is framed on the output.
- SDR pipeline: compositing and effects work on encoded (non-linear) values with premultiplied alpha in RGBA16F targets (RGBA8 if float rendering is unavailable). Effects unpremultiply, apply, clip to 0–1 (as an 8-bit pipeline would), and re-premultiply. Vignette blends straight color and keeps alpha, so transparent areas stay transparent. This is a deliberate difference from BananaV's description of VEGAS, which blends premultiplied color.
- Effect formulas (HSL Adjust, Invert, Vignette) follow BananaV's documentation of VEGAS's behavior. SandBox has not compared them with VEGAS output itself, so it claims no pixel equivalence. The GPU shaders agree with the CPU reference in `core/effects.ts` within ~2/255 (up to 5/255 at numerically ill-conditioned near-white colors). Run `tests/browser/effects.html` to check this on any GPU.
- Stills are uploaded as **premultiplied** `ImageBitmap`s, because WebGL ignores its unpack-premultiply flag for ImageBitmaps.
- Container rotation (phone video) is applied in the placement shader. All four orientations have been checked against ffmpeg's autorotate.
- Text is rasterized with Canvas 2D into a transparent, frame-sized source (cached per style) and positioned by Pan/Crop. Fonts are offered only if the system actually renders them. Fallback is the browser's `sans-serif`.

## Media and frames (`media/`)

- Files are read in place with `BlobSource`: only the byte ranges a decoder asks for are loaded, and nothing is copied or uploaded.
- Video frames come from two paths:
  - **Sequential lanes** (one per timeline event) serve playback and export. A lane decodes forward and restarts only on a backward jump or a jump of more than 2 s. Two events using one file at different times get independent lanes.
  - **Exact access** serves the paused or scrubbed playhead. At most one decode per file is in flight, newer requests replace queued ones, and superseded requests resolve to `null`, so the latest position always wins and stale frames never replace newer ones.
- Every returned sample is a clone owned by the caller and closed after drawing. Caches are small because VideoFrames pin decoder memory.
- **Media generations.** Each attachment of media to an asset gets a new `MediaLibrary.generation`. Thumbnails and waveform peaks are owned by the library per generation (bitmaps closed on release); decoders, decode lanes, cached frames, PCM chunks and compositor texture versions are keyed by it. Results still in flight for older media are discarded, and nothing is cached for offline assets, so requests made before media reconnects simply run again afterwards. Thumbnails and peaks are not stored in `.sbx` files.
- In **interactive** use a frame that fails to decode is left out and retried on the next draw. **Export** is strict (`buildFrame(…, strict)`): an offline or undecodable source, or a missing frame at or after the source's first frame, fails the render with the file name and timecode. Before a source's first frame nothing is shown; past its last frame the last frame holds to the event's end.

## Audio (`audio/`)

- Decoded PCM is held in 4-second chunks at each file's native rate, with least-recently-used eviction beyond a budget of about 3 minutes of stereo 48 kHz.
- The mixer reads only resident chunks and reports missing ones, which play silent. Export waits for every chunk.
- Chunks read in the last 2 seconds are never evicted: past the budget, many simultaneous sources would otherwise evict each other's current audio. The budget is exceeded only by what is actually playing.
- Mixer: event gain × track volume × crossfade gain. Sources are read through a band-limited interpolator: a 32-tap Kaiser-windowed sinc (β 8.6) tabulated at 4096 phases, with its cutoff at 0.46 of the lower sample rate when rates differ. For a 44.1 kHz source in a 48 kHz project, spurious components stay below −78 dBc up to 20 kHz and the passband is flat to about 18 kHz (4-point Hermite left images of 10–15 kHz content only 26–14 dB down). At equal rates, whole-sample positions pass through unchanged. It costs about 18 % more than Hermite (`tests/bench/`). A soft clipper on the output is the identity up to −1 dBFS and limits overs toward full scale, so normal levels are untouched; there is no global gain change.
- **Playback clock = audio output.** The main thread mixes 2048-frame blocks about 0.4 s ahead. An AudioWorklet copies each block out at the exact context frame it was scheduled for (late portions are skipped and gaps play silence), so an underrun never shifts sync. The video frame shown is the one for the time reaching the speakers (`getOutputTimestamp`), plus the recent draw time. Edits made during playback reach the sound within that 0.4 s lead.

## Export (`engine/export.ts`)

- Export renders every frame exactly, at full resolution, with its own compositor and decode lanes. Preview frame dropping and preview quality never affect it.
- Codecs are chosen by actually checking the browser's encoders (`canEncodeVideo/Audio`) at the project size. MP4 uses H.264 with AAC, or Opus where the browser has no AAC encoder. WebM uses VP9 (or VP8) with Opus.
- Output streams to a file picked with `showSaveFilePicker` (MP4 with the `moov` box at the end). Without that API it falls back to an in-memory buffer and a download.
- **A render completes or changes nothing.** The browser writes to a pending copy that replaces the destination only on `close()`. Mediabunny closes its target on cancel as well, which would commit a partial file, so it writes through a proxy stream whose close does nothing; `runExport` commits only after the output is finalized and aborts on any failure or cancel. Offline media, streams this browser cannot decode, and (without an audio encoder) silence the user has not confirmed are refused before rendering starts. The dialog allows one render at a time.

## Persistence (`core/projectFile.ts`, `persist/`)

- `.sbx` is versioned JSON (`format: "sandbox-project"`, `version: 1`) holding the project model.
- Media is referenced by name, size, modification time and a fingerprint: the SHA-256 of the size plus the first and last MiB. Media is never embedded.
- Loading treats the file as untrusted. The text is size-capped before parsing. Every value is type- and range-checked, unknown fields are dropped, identifiers are restricted to `[A-Za-z0-9_-]`, and newer format versions are refused with a message. Project files contain no executable content.
- **Unsaved work** is tracked by identity: the project is saved exactly when the current project object is the one last written to (or opened from) a file. That covers imports and settings in a project without events, and undoing back to the saved state. A save writes the snapshot it serialized and marks only that snapshot saved, so edits made during the write stay unsaved; saves run one at a time; a save that finishes after another project was opened does not adopt it. Imports, relinks and handle reconnection likewise check the project session after each await.
- Autosave goes to IndexedDB 1.5 s after an edit, and at once when the page is hidden or closed (the close also asks for confirmation when work is unsaved). Imported files' `FileSystemFileHandle`s are stored too, so a reload can reconnect media after a single permission prompt. A restored autosave counts as unsaved unless it had been saved to a file.
- **Relinking** requires the same media: equal size and fingerprint, and agreeing stream metadata (picture size and rotation, audio rate and channels, duration). A different file is refused, never substituted; replacing a file's content deliberately is a future workflow. Streams the current browser cannot decode are reported but are not a mismatch.
- OPFS is not used yet. Copying imported media into OPFS would duplicate potentially huge files, and file handles cover Chrome and Edge without copying. OPFS remains the candidate for caching thumbnails and peaks and for browsers without handles.
