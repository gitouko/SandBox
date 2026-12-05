# SandBox architecture

This document explains how SandBox is put together and records the decisions that the code alone does not make obvious. For commands and conventions, see [AGENTS.md](../AGENTS.md). For verification evidence and open work, see [status.md](status.md).

## Layers

| Folder | Responsibility | Runs in |
|---|---|---|
| `src/core` | Authoritative model and pure logic: time, project, edits, history, Pan/Crop, crossfades/layering, effect reference math, `.sbx` format | Browser and Node (unit-tested) |
| `src/media` | File probing, thumbnails, waveform peaks, decoded video frames | Browser |
| `src/audio` | Chunked PCM cache, the mixer, real-time output (AudioWorklet), pitch-shifted runs (worker + WebAssembly) | Browser (mixer, pitch runs and shifter also in Node) |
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
- **Event Properties** edits exact values: position, length and source start (slip, `slipEvents`) move the focused event with its group by one clamped delta, so links stay in sync, and the dialog says when the source or the timeline limited a value; opacity, gain and pitch are absolute values for every selected video or audio event, and fields whose selected events differ show "mixed".
- **Tracks** reorder by dragging a header (not its buttons, fields or slider): the insertion line follows the pointer, the list scrolls at its edges, Esc cancels, release is one undo step (`moveTrack`). Video stacking follows track order at once.
- **Effects added to a selection** (Video FX panel, a drop onto a selected event, Event FX "Add" with several selected) go to every selected video event, each with its own instance and id, in one undo step; a drop onto an unselected event adds to that event alone and selects it (`App.addEffect`). Audio events never get video effects.
- **Pitch commands** (`=`/`-`, Shift for an octave, Ctrl for a cent, Ctrl+Shift to reset; numpad +/− too) apply to the selected audio events when there are any, each from its own pitch and clamped on its own, one undo step per press; otherwise `=`/`-` keep zooming the timeline and Ctrl+=/- stay the browser's zoom. They never fire while typing or in a dialog or the Event FX window.
- **Typed numbers** (`ui/dom.ts`): every adjustable number has a field. Empty or malformed text is not a value (the field restores); the shown text of a value is never re-committed, so a display rounded to two decimals cannot round the project; arrow keys step from the exact value; dragging the label scrubs, Esc or pointer cancel reverts the scrub, and a lost capture keeps it. Gains are typed in dB, times as timecode or seconds, pitch in semitones with cents.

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
  - Curves are the six presets of `core/anim.ts` (below); there is no pivot spline, smoothness or Bézier handle.
- Keyframe activation rule: a single keyframe is a static transform and is edited wherever the cursor is. Animation starts only when the user adds a keyframe. After that, an edit modifies the keyframe at the cursor or creates one there.
- **Replaced media (`PanCrop.ref`).** Keys stay in the coordinates of the source they were made for. When Replace Media changes the picture size, events record that size as `ref`, and `panAt`/`writePanAt` map between it and the current source: the new picture is fitted inside the old picture's area, centered and unstretched. With the same aspect ratio the framing is identical; with another one the new picture shows with bars on two sides where the old one filled the frame (no mapping can avoid that). Crop edges map the same way; a zero crop stays zero. Replacing back to the original size drops `ref`, so nothing accumulates. Every reader and writer of Pan/Crop state (renderer, preview handles, Pan/Crop window, curve view) goes through these two functions.

### The Pan/Crop workspace (`ui/panCropEditor.ts`)

- The workspace shows the decoded source frame at the cursor (its own exact-access channel, so it never supersedes the preview; skipped during playback), the box with eight resize handles, a separate rotation handle, the center (the rotation pivot), an "F" that turns and mirrors with the box to show which corner becomes the output's top left, the edge crop, the letterbox extent and an optional grid in source pixels.
- The **camera** (zoom, pan) is view state: wheel zooms about the pointer, dragging outside the box (or with the middle button or Space) pans, Fit frames the source and the whole box, including off-center and rotated boxes. None of it touches the project.
- **Gestures** capture the event, the animation time, the starting state and the screen-to-source mapping at pointer down and compute every update from those, so neither the box changing size nor a re-render nor a selection change alters the gesture. Each gesture is one undo step; Esc or pointer cancel reverts it; a lost pointer capture keeps what was done.
- Resizing works in the box's own axes: from the center by default (Alt inverts), the aspect locked by the "Lock box aspect" preference (Shift inverts). Sizes stop at one source pixel; handles do not cross over, since flipping is a separate setting. Moving can be limited to X or Y (Shift picks the dominant axis) and snaps the box to the source's edges and center.
- The DOM is built once per event and updated in place; the Event FX window (`ui/floatingWindow.ts`) is movable, resizable from every edge, maximizable, remembered between sessions and kept reachable when the viewport shrinks.
- Its keyframe strip is the shared keyframe view (below); the fields, handles and workspace edit at the keyframe cursor.

## Keyframe animation (`core/anim.ts`)

- **Curves.** Each key's `interp` shapes the segment to the next key, with u the normalized time in the segment: Linear `u`, Fast `1 − (1 − u)²`, Slow `u²`, Smooth `3u² − 2u³`, Sharp `4u³ − 6u² + 3u`, Hold `0` until the next key. These are the formulas BananaV uses for VEGAS's interpolation types; SandBox has not compared them with VEGAS output, so no numerical parity is claimed. All rise monotonically, so values never overshoot their keys. Before the first key the first value holds, after the last the last value holds; at a key's exact time its own value applies.
- **Values.** Numbers and number arrays interpolate; booleans (flips, the vignette's invert) are discrete and change exactly at the next key. Angles and hue interpolate as numbers: 350° to 10° turns back through 180°, 0° to 720° turns twice. The value typed is the path taken; nothing is wrapped to the shortest way.
- **Exact subdivision.** A key inserted into a segment (Add, a split, an edit at a new time) must not change the motion. The part [a, b] of an easing E, rescaled to [0, 1], is `(E(a + (b − a)u) − E(a)) / (E(b) − E(a))`; each key stores the part of its curve it uses as `span` (omitted when whole, and for Linear and Hold, where it does not matter). Splitting at u gives `[a, w]` and `[w, b]` with `w = a + (b − a)u`: values and, where the curve is smooth, the rate of change are continuous (unit-tested to 1e-9, down to one-tick segments). Deleting a key whose spans adjoin its predecessor's joins them again, so an untouched inserted key leaves no trace. Editing a key's values keeps the shape of the curves on both sides; choosing an interpolation starts a whole curve. Degenerate spans (narrowed to nothing by repeated splitting) fall back to linear, which is then indistinguishable.
- **Splits.** The right half of a split animated event gets a key at its first frame holding exactly the animated value (Pan/Crop and every animated effect); keys outside the event stay as context. Static Pan/Crop (one key) stays static.
- **Effects.** An effect is static (`params`) or animated (`keys`, every parameter per key). Animation starts with "Animate" (one key at the event's start); from then on a change at the cursor edits or adds the key there, even with one key. Turning it off keeps the values at the cursor (after a confirmation when there are keyframes; undo restores them). The renderer evaluates effects at animation time before the unchanged GPU shaders (`effectAt`), so preview, playback and export agree.
- **Cost.** Pan/Crop evaluation is written out (no generic object walk) and costs 30–170 ns per evaluation with up to 1,000 keys, below 0.1.1's 80–200 ns (`tests/bench/animation.ts`).

### The keyframe view (`ui/keyframes.ts`)

- One controller serves Pan/Crop and every effect: a ruler, the keyframe lane and a curve of one chosen value, over a view of the event's time that scrolls (wheel, scroll bar) and zooms (Ctrl+wheel about the pointer, buttons about the cursor, Fit) independently of the timeline and of the Pan/Crop camera. Zooming in shows frame cells; times snap to frames.
- Keys: click, Ctrl+click and Shift+click select; dragging moves the selection by whole frames, never onto a key that is not moving and never out of the event (`clampKeyShift`); one undo step, Esc or pointer cancel reverts, lost capture keeps. A typed timecode moves a single selected key; a collision is refused with a message. The interpolation menu and the context menu set curves of the selection (or the key at the cursor). Copy, paste and duplicate work at the cursor, only into the same kind of value and never over existing keys or past the event end.
- The curve is sampled from the evaluator at every pixel and on both sides of every key, so holds draw as true steps; it shows units, the range, the value at the cursor and the selected segment.
- "Sync cursor" (on by default) ties the keyframe cursor to the timeline cursor; off, the controller keeps its own cursor inside the event and edits there (the timeline does not move). Keys always land on a frame inside the event: a cursor past the end edits the last frame.

## Crossfades and stacking (`core/timeline.ts`)

- Crossfade **lengths are derived from overlaps, never stored**, so removing an overlap removes its crossfade, and trims and moves update them automatically. **Whether** an overlap crossfades is stored on its two events: `crossfadeOut` on the earlier, `crossfadeIn` on the later, both required.
- The automatic crossfade setting decides only overlaps created from then on, like VEGAS: an edit that places, moves or resizes events (`insertMedia`, `insertText`, paste, duplicate, move, trim) calls `stampCrossfades(before, after, ids)`, which sets both sides of every partial overlap those events have afterwards but did not have before (on the same track). Overlaps that existed keep their state even when their length changes within the same edit, so dragging inside a crossfade with the setting off keeps it. Separating a pair and overlapping it again in a later edit is a new overlap. Splits copy both flags to both halves; undo restores snapshots; toggling the setting changes no event.
- Flags are per side, as VEGAS keeps one fade-in and one fade-out per event. Where one event has several partial overlaps on the same side (three-way overlaps), a new overlap's setting applies to that side for all of them.
- Format 1 projects crossfaded every overlap exactly when the setting was on, so migration sets both flags of every event to the saved setting; rendering is unchanged (the owner's project renders pixel-identically to 0.1.1).
- On one track, events stack in start order (later on top; equal starts keep their list order). When a later event *partially* overlaps an earlier one, the overlap is a crossfade:
  - picture: `below·(1−u) + incoming·u`, a linear dissolve;
  - sound: equal-power gains (`sin`/`cos`).
- Contained or same-start events don't crossfade; they draw on top. With several overlaps, each event's fade-in is its longest partial overlap with an earlier event, and the dissolves nest in start order.
- Overlaps that do not crossfade stack: the later event draws on top and overlapping audio sums.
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
- **Looping media** (`Asset.loop`, set by Replace Media or Project Media → Loop Media) is read at `source time mod duration` in ticks (`mediaTime`), exactly, for picture and sound alike, so the loop never drifts. Each repeat lasts the file's duration (its longest stream): a shorter video stream holds its last frame and a shorter audio stream is silent until the next repeat. Animation time does not wrap. Taps of the resampler that cross the end of the file read silence, a band-limited cut like any edit.
- **Playback clock = audio output.** The main thread mixes 2048-frame blocks about 0.4 s ahead. An AudioWorklet copies each block out at the exact context frame it was scheduled for (late portions are skipped and gaps play silence), so an underrun never shifts sync. The video frame shown is the one for the time reaching the speakers (`getOutputTimestamp`), plus the recent draw time. Edits made during playback reach the sound within that 0.4 s lead.

## Pitch (`audio/pitch.ts`, `audio/stretch.ts`, `third_party/`)

- **Shifter.** Signalsmith Stretch (MIT, vendored at a pinned revision with Signalsmith Linear) compiled with SandBox's small C interface into `stretch.wasm` (85 KB, Zig 0.17.1, build-time only). Each audio event has an integer `pitch` in cents (±2400); the transposition ratio is `2^(cents/1200)`; the length never changes. Blocks of 150 ms with an eighth-block hop: on sines from 82 Hz to 1.6 kHz across ±2 octaves the mean pitch error is 1.4 cents (Signalsmith's 120 ms quarter-hop default: about 4 cents, 20 cents on low notes), without more pre-echo (`tests/bench/pitch.ts`). Latency (150 ms) is compensated exactly; onsets stay within 1 ms.
- **Gating.** A segment is processed alone, with silence before and after: nothing outside it can reach the processor, so no neighbouring material leaks in (tested bit-exactly). Very short notes come out closer to an ideally shifted tone this way than with shorter blocks or mirrored padding (measured: 0.97 similarity for one 60 fps frame, 0.99 for 33–100 ms).
- **Runs.** Events on one track with the same media, pitch and alignment (`start − offset`) that touch or overlap form one run, processed as one segment and read by each event for its part: an untouched split sounds exactly like the unsplit event (bit-identical), and duplicates of one note share their run. Runs are indexed in native samples of logical source time; for looping media the input is read at the wrapped positions through the band-limited interpolator, so the shifted audio continues across loop boundaries.
- **Where it runs.** `PitchCache` processes runs one at a time in a worker (`pitchWorker.ts`), in the order playback or export asks for them, and receives them in pieces: playback asks 3 s ahead and plays what is ready (the rest is silent and reported missing), skips runs nobody asked for lately (an intermediate pitch while holding `=`), and keeps about two minutes of processed stereo, dropping the least recently used runs not in use. Export has its own cache and waits for every run; a processing failure fails the render with a message, never plays unshifted audio. Results are keyed by media generation, so relinked or replaced media never plays old processing. WebAssembly arithmetic is deterministic and the processor's random engine has a fixed seed, so playback and export compute the same samples.
- **Zero pitch** takes the unchanged 0.1.1 mixer path (bit-identical output).

## Export (`engine/export.ts`)

- Export renders every frame exactly, at full resolution, with its own compositor and decode lanes. Preview frame dropping and preview quality never affect it.
- Codecs are chosen by actually checking the browser's encoders (`canEncodeVideo/Audio`) at the project size. MP4 uses H.264 with AAC, or Opus where the browser has no AAC encoder. WebM uses VP9 (or VP8) with Opus.
- Output streams to a file picked with `showSaveFilePicker` (MP4 with the `moov` box at the end). Without that API it falls back to an in-memory buffer and a download.
- **A render completes or changes nothing.** The browser writes to a pending copy that replaces the destination only on `close()`. Mediabunny closes its target on cancel as well, which would commit a partial file, so it writes through a proxy stream whose close does nothing; `runExport` commits only after the output is finalized and aborts on any failure or cancel. Offline media, streams this browser cannot decode, and (without an audio encoder) silence the user has not confirmed are refused before rendering starts. The dialog allows one render at a time.

## Persistence (`core/projectFile.ts`, `persist/`)

- `.sbx` is versioned JSON (`format: "sandbox-project"`, `version: 2` since 0.1.2) holding the project model. Format 2 adds the six interpolations and curve spans, effect keys, crossfade flags, pitch, looping assets and Pan/Crop reference sizes. Format 1 files are migrated on load to exactly their old meaning (crossfade flags from the saved setting, pitch 0, static effects, no looping) and are not rewritten until saved; 0.1.0 and 0.1.1 refuse format 2 files with "saved by a newer SandBox" rather than dropping what they don't know.
- Media is referenced by name, size, modification time and a fingerprint: the SHA-256 of the size plus the first and last MiB. Media is never embedded.
- Loading treats the file as untrusted. The text is size-capped before parsing. Every value is type- and range-checked, unknown fields are dropped, identifiers are restricted to `[A-Za-z0-9_-]`, and newer format versions are refused with a message. Project files contain no executable content.
- **Unsaved work** is tracked by identity: the project is saved exactly when the current project object is the one last written to (or opened from) a file. That covers imports and settings in a project without events, and undoing back to the saved state. A save writes the snapshot it serialized and marks only that snapshot saved, so edits made during the write stay unsaved; saves run one at a time; a save that finishes after another project was opened does not adopt it. Imports, relinks and handle reconnection likewise check the project session after each await.
- Autosave goes to IndexedDB 1.5 s after an edit, and at once when the page is hidden or closed (the close also asks for confirmation when work is unsaved). Imported files' `FileSystemFileHandle`s are stored too, so a reload can reconnect media after a single permission prompt. A restored autosave counts as unsaved unless it had been saved to a file.
- **Relinking** requires the same media: equal size and fingerprint, and agreeing stream metadata (picture size and rotation, audio rate and channels, duration). A different file is refused, never substituted. Streams the current browser cannot decode are reported but are not a mismatch.
- **Replacing** (Project Media → Replace Media…) deliberately substitutes different content: the file becomes a new asset with its own id, every event using the old asset points to it in one undo step, and everything else on the events stays (timing, source offsets, groups, Pan/Crop keys, effects and their keys, gain, pitch, crossfades). The file must have the streams the events use (a picture for video events, sound for audio events) or it is refused with the reason. If the events read source times past its end it can only replace looping. The old asset's media stays attached (its decoded frames, audio and pitch runs are dropped), so undo and redo switch back and forth at once; on reload, a missing old file is offline like any other.
- OPFS is not used yet. Copying imported media into OPFS would duplicate potentially huge files, and file handles cover Chrome and Edge without copying. OPFS remains the candidate for caching thumbnails and peaks and for browsers without handles.
