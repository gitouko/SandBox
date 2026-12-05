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
- Direct manipulation in the preview uses an **object transform** derived from the same state: where the source's center lands, its scale and its visible rotation. `fromObject` converts back, and round-trips are exact (unit-tested). With the aspect maintained, a manipulated box takes the frame's aspect so the picture can move freely. Letterboxing that an unrotated box was applying moves into the edge crop, so nothing visible changes. A rotated box's letterbox can't be expressed as an axis-aligned crop, so it is dropped on the first direct manipulation.
- The default box is the smallest box with the frame's aspect that contains the whole source. That is exactly the identity when the source and frame sizes match, and otherwise fits the picture with transparent bars.
- **Deliberate differences from VEGAS/BananaV:**
  - Flips are on/off flags that switch at their keyframe. VEGAS and BananaV store a flip as a negative box width, which interpolates through zero width.
  - Keyframe times are anchored to the *content* (`animation time = offset + (t − start)`) rather than to the event's left edge. Splits and trims therefore preserve animation alignment with no rewriting, and extending a trimmed event brings its keyframes back.
  - Interpolation is linear or hold only. There is no pivot spline or smoothness.
- Keyframe activation rule: a single keyframe is a static transform and is edited wherever the cursor is. Animation starts only when the user adds a keyframe. After that, an edit modifies the keyframe at the cursor or creates one there.

## Crossfades and stacking (`core/timeline.ts`)

- Crossfades are **derived from overlaps, never stored**, so removing an overlap removes its crossfade, and trims and moves update them automatically.
- On one track, events stack in start order (later on top; equal starts keep their list order). When a later event *partially* overlaps an earlier one, the overlap is a crossfade:
  - picture: `below·(1−u) + incoming·u`, a linear dissolve;
  - sound: equal-power gains (`sin`/`cos`).
- Contained or same-start events don't crossfade; they draw on top. With several overlaps, each event's fade-in is its longest partial overlap with an earlier event, and the dissolves nest in start order.
- With automatic crossfades off (a project setting, so renders stay reproducible), overlaps stack and overlapping audio sums. Unlike VEGAS, which only affects new overlaps, the toggle applies to every overlap in the project.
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

## Audio (`audio/`)

- Decoded PCM is held in 4-second chunks at each file's native rate, with least-recently-used eviction beyond a budget of about 3 minutes of stereo 48 kHz.
- The mixer reads only resident chunks and reports missing ones, which play silent. Export waits for every chunk.
- Mixer: event gain × track volume × crossfade gain. Sources are resampled with 4-point Hermite interpolation. A soft clipper on the output is the identity up to −1 dBFS and limits overs toward full scale, so normal levels are untouched; there is no global gain change.
- **Playback clock = audio output.** The main thread mixes 2048-frame blocks about 0.4 s ahead. An AudioWorklet copies each block out at the exact context frame it was scheduled for (late portions are skipped and gaps play silence), so an underrun never shifts sync. The video frame shown is the one for the time reaching the speakers (`getOutputTimestamp`), plus the recent draw time. Edits made during playback reach the sound within that 0.4 s lead.

## Export (`engine/export.ts`)

- Export renders every frame exactly, at full resolution, with its own compositor and decode lanes. Preview frame dropping and preview quality never affect it.
- Codecs are chosen by actually checking the browser's encoders (`canEncodeVideo/Audio`) at the project size. MP4 uses H.264 with AAC, or Opus where the browser has no AAC encoder. WebM uses VP9 (or VP8) with Opus.
- Output streams to a file picked with `showSaveFilePicker` (MP4 with the `moov` box at the end). Without that API it falls back to an in-memory buffer and a download. Rendering can be canceled, and a canceled file is discarded.

## Persistence (`core/projectFile.ts`, `persist/`)

- `.sbx` is versioned JSON (`format: "sandbox-project"`, `version: 1`) holding the project model.
- Media is referenced by name, size, modification time and a fingerprint: the SHA-256 of the size plus the first and last MiB. Media is never embedded.
- Loading treats the file as untrusted. The text is size-capped before parsing. Every value is type- and range-checked, unknown fields are dropped, identifiers are restricted to `[A-Za-z0-9_-]`, and newer format versions are refused with a message. Project files contain no executable content.
- Autosave goes to IndexedDB 1.5 s after an edit. Imported files' `FileSystemFileHandle`s are stored too, so a reload can reconnect media after a single permission prompt.
- Relinking matches by fingerprint, or by name and size. A file with different content but the same type and length can be linked with a warning.
- OPFS is not used yet. Copying imported media into OPFS would duplicate potentially huge files, and file handles cover Chrome and Edge without copying. OPFS remains the candidate for caching thumbnails and peaks and for browsers without handles.
