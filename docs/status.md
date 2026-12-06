# Status and continuation

Updated: 2026-12-06, at the end of the Prototype 0.2.0 session.

## Where things stand

- **Version:** 0.2.0 (`package.json`, About dialog, `.sbx` files record `SandBox 0.2.0`).
- **Base:** GitHub `gitouko/SandBox` at `b46263d` ("v0.1.5"). 0.2.0 is uncommitted work on a local branch `v0.2.0-work` in the agent's workspace, delivered as files into the owner's working folder. **Nothing was pushed, merged, published or released.** The owner's `.veg` projects and media stay in the git-ignored `tests/e2e/media/` (`veg/` for the projects).
- **Project format 6.** 0.2.0 opens formats 1–5 unchanged in meaning (events play at rate 1) and saves format 6, which 0.1.5 refuses with its "newer SandBox" message. Opening never rewrites a file; saving over an older-format file asks first.
- **Dependencies:** unchanged (`mediabunny` 1.66.5 — its built-in WAV and FLAC writers are used, no extension; `typescript` 7.0.2, `vite` 8.4.1, `@types/node` 24.19.4; vendored Signalsmith Stretch and Linear). No new or upgraded dependency. **No third-party code copied**: BananaV (revision `b90f413…`) was consulted for format facts only, each marked in [veg-format.md](veg-format.md).
- **Mission and release strategy:** [roadmap.md](roadmap.md).

## What 0.2.0 changed

| Area | 0.1.5 | 0.2.0 |
|---|---|---|
| VEGAS projects | — | **Import of `.veg` files** (File › Import VEGAS Project, or Open): a defensive Wave64 reader (layouts by record size; damaged files refused with a message, the open project untouched), an intermediate VEGAS document, and a mapping to SandBox (below). The source file is only read |
| Import report | — | Aggregated findings (Verified, Implemented, Partial, Inferred, Preserved, Unsupported, Unreadable) by kind with counts, filters, **step-through to each place** (selects the event, moves the cursor), Copy as Text; reopened from File › Native Import Report |
| Native media | — | Native paths become offline assets; **Locate** one file once for all its events (or any file in its place): same asset, timing, rates, Pan/Crop (native size kept as reference) and effects; the native path stays as origin |
| Retiming | — | **Playback rates and reverse playback** on events (source clock separate from animation), with splits, trims, slips and extension room in source time; rated audio keeps its pitch |
| Rendering native features | — | What SandBox cannot render is kept as native records (saved) and **listed before rendering**; Render needs a tick to proceed |
| Audio Track FX window | The keyframe pane squeezed the configuration area | A **splitter** between them (persisted, keyboard-movable, minimums on both sides); same for the Event FX window |
| Menus | Grid and ruler as long flat lists | **Nested Grid and Ruler submenus** (keyboard: arrows open and close) |
| Timeline toolbar | Zoom controls crammed in 208 px (the zoom field showed "V 2.57") | A **bottom toolbar** as in VEGAS: transport, Delete, Trim Start/End, Split, Insert Marker, snapping, automatic crossfades (both moved here from the top toolbar), Auto Ripple with its mode, Ignore Event Grouping, Bypass All Audio FX, and **typed Cursor, Start, End and Length fields**; zoom under the track headers, nothing clipped |
| Editing modes | — | **Auto Ripple** (Ctrl+L; Affected Tracks / with Markers / All Tracks), **Ignore Event Grouping** (Ctrl+Shift+U), **Bypass All Audio FX**, **Trim Start/End** (Alt+[ / Alt+]); all persisted as preferences |
| Audio events | — | **Channels**: Both, Left Only, Right Only, Combine (halved sum), Swap (Event Properties and right-click) |
| Frame rates | The listed rates | **Custom rates** typed as a fraction, 1–240 fps, wherever frames last a whole number of ticks (e.g. 60000/1001, 120, 240000/1001) |
| Render As | MP4, WebM | **MP4, WAV (16-bit PCM), FLAC** (where the browser can encode it); MP3, WMV and AVI listed as unavailable with the reason; WebM kept in the engine, not listed |
| Format | 5 | 6 |

### What the import maps

Tracks (order, names, video/audio), events (start, length, offset, takes with the active one, groups), media and subclips (reversed ones play backward), generated Solid Color and Text, Pan/Crop (position, size, rotation, flips, keep aspect, keys with curves), fades and crossfades with their curves, event level and normalize gain, opacity, pitch, playback rate, compositing mode, level and parent/child depth, audio track volume and pan, HSL Adjust and Invert (OFX) and the legacy Invert (inferred), markers, tempo and meter, project size, rate and sample rate. Kept and reported but not rendered: other Video FX, Audio Event and Track FX chains, envelopes, masks, Track Motion, regions, the Test Pattern generator.

## Verification evidence

Environment: Linux VM, headless Chrome with **software WebGL** (SwiftShader), 2 vCPUs, Node 22.

| Check | Result |
|---|---|
| `npm test` | **221 unit tests pass** (194 in 0.1.5). New: the Wave64 reader against non-RIFF input, every truncation, oversize chunks, nesting depth and 400 random byte corruptions (only clean refusals or reported issues); VEGAS 8 and Pro 11 layouts written field by field; native effect records of both layouts with keys; exact time conversion and frame alignment; import of rates, pitch, groups and the legacy Invert with an exact format 6 round trip; **the owner's four projects** (SHA-256 checked; skipped when absent): version, tracks, events, rated events, Pan/Crop count, every effect record consumed exactly, no reader issue, nothing skipped, exact save/reopen; retimed events (source clock, splits at any rate and direction within 1 tick, trims, slips, room, located media, format 6 validation, audio at ×0.5 and ×2 keeping 440 Hz within 5 cents, one processing run across a split); Auto Ripple in all scopes and edits; Ignore Event Grouping; event channels against their definitions |
| `npm run check`, `npm run build` | clean |
| `check_v020.py` (new) | **52/52**: A — the four projects through the interface: counts equal the reader's, report shown, save and reopen identical, `.veg` files byte-identical afterwards. B — `X Goes Crazy.veg` located with `fredcrazy.mp4`: same asset id, origin kept, one undo step, 628 events unchanged, Pan/Crop reference 480×360, rated events kept, 6/6 frames render, the mix and a rated event play. C — synthetic frame-index video: plain, rate 2, split of a rated event, reverse (counts down 99, 98, 89, 49); a 220 Hz tone at rate 0.5 stays 220 Hz and lasts 6 s. D — three damaged files refused with a message, project unchanged. E — the bottom toolbar (no clipped field), Ctrl+L, a rippled delete on linked tracks, Ctrl+Shift+U, typed cursor and selection, Bypass All Audio FX, the render warning and consent. F — Render As list; a WAV render is 16-bit PCM stereo at the project rate, exactly 2 s, and **equals the project mix to 1 LSB** |
| `check_v014.py` against the **0.1.3 build** (built from `45d5025`) | **71/71**: the owner's `test 0.1.3.sbx` (5 tracks, 52 events, 18 pitched) opens unchanged; **all 304 preview frames identical RGB** in 0.1.3 and 0.2.0; full and region renders: decoded audio identical to the 0.1.3 build, pictures within encoder run-to-run variation (median 0.36/255, max 1.57); against the owner's 0.1.3 render median 1.47 (max 3.83), audio aligned at 0 samples; the 0.1.4 workflow through the interface |
| `check_v015.py` against the **0.1.5 build** (built from `b46263d`; the suite expects a 0.1.4 build, unavailable here) | 17/18: **40/40 preview frames identical RGB** in 0.1.5 and 0.2.0, the 0.1.5 project opens unchanged, saves as format 6 and reopens to itself, part B (seamless splits, EQ, Difference Squared) all pass. The one failure is its first check, which requires the old build to write format 4 (0.1.5 writes 5) |
| `check_v013.py`, `check_v012.py`, `check_features.py`, `check_timeline.py`, `check_effects.py`, `check_export.py` | all pass: 46, 68, all 12 feature flags true, timeline all true, every GPU-vs-reference row, 12 export cases |
| `check_pancrop.py`, `check_integrity.py`, `check_lifecycle.py`, `check_format1.py` (0.1.1 build from `21b29a8`), `check_rotation.py`, `check_sync_scale.py`, `check_owner_project.py` | no failures |
| `check_legacy.py` | not run to completion: its replacement media (`funny rage 2020 480p.mp4`) is not in this workspace |
| `monkey.py` (random interaction) | seeds 21, 22, 23 × 300 steps: no page or console errors, every periodic save reopens exactly, undo all the way returns the start and redo the end. Seed 23 skipped 38 of its 300 actions (clicks that timed out, the harness's tolerated case; 3 and 10 for the others) |

### Measurements (this VM; Node, median of 5)

| Project | Size | Read | Map to SandBox | Save + reopen | Report |
|---|---|---|---|---|---|
| `scan.veg` (VEGAS 8.0, 24 tracks, 7,943 events, 6,119 rated) | 5.8 MB | 299 ms | 121 ms | 107 ms | 22 kinds, 14,725 findings |
| `THE EPICNESS OF FLIPPY VEG FILE.veg` (Pro 11.1) | 2.9 MB | 96 ms | 114 ms | 39 ms | 78 kinds, 3,881 findings |
| `X Goes Crazy.veg` (Pro 11.1) | 0.7 MB | 15 ms | 30 ms | 8 ms | 41 kinds, 717 findings |
| `CoolVEGReplace.veg` (Pro 12.0) | 0.55 MB | 19 ms | 17 ms | 9 ms | 26 kinds, 540 findings |

### The owner's projects (what the report says)

- **CoolVEGReplace.veg** (Pro 12, 7 tracks, 774 events, 640×360 24 fps): 5 kinds implemented, 19 preserved (track Noise Gate/EQ/Compressor, Pitch Shift and ExpressFX Distortion plug-ins…), 1 partial, 1 unsupported.
- **THE EPICNESS OF FLIPPY VEG FILE.veg** (Pro 11.1, 7 tracks, 1,455 events, 3 rated, 1080p 29.97): 6 implemented, 69 preserved (1,230 Distortion, 649 Pitch Shift plug-in instances…), 1 inferred (the legacy Invert, 87 places), 2 unsupported.
- **X Goes Crazy.veg** (Pro 11.1, 2 tracks, 628 events, 2 rated): 5 implemented, 34 preserved (313 Distortion, Mirror, Radial Pixelate, Color Curves, Swirl…), 2 inferred.
- **scan.veg** (VEGAS 8.0, 24 tracks, 7,943 events, 6,119 rated): 6 implemented, 10 preserved, 3 inferred (rated audio stretch methods 2 and 3, the legacy Invert), 1 partial, 2 unsupported.

## Not verified

- Anything on the owner's hardware (RTX 4070, Windows 11, Chrome and Edge): GPU parity, real-GPU playback and render speed, real file pickers.
- **Against VEGAS itself:** no imported project was compared with a VEGAS render. In particular: the shapes of the native fade and keyframe curves, the legacy Invert, the rated-audio stretch (pitch kept, inferred from the method field), the audio pan law, Text sizes, Pan/Crop smoothness. The event channel values other than Both (from research; no corpus project uses them).
- Projects from VEGAS 13 and later (none in the corpus).
- FLAC rendering (this headless Chrome has no FLAC encoder; the option says so). Listening to WAV renders.
- Frame rates such as 23 or 29 fps (refused).

## Decisions made without explicit owner guidance

1. **Located media keeps the native identity.** A file located for a native path becomes that asset in place (same id), any file is accepted, and a different picture size is absorbed by keeping the native size as the Pan/Crop reference.
2. **Times are not snapped** except within one 100 ns unit of a frame boundary (VEGAS's own rounding); everything else keeps its exact value.
3. **Unsupported project rates** fall back to the nearest listed rate and are reported (no silent retiming of events).
4. **Rated audio keeps its pitch** (the corpus's stretch-method values read as pitch-preserving); reported as inferred.
5. **Reversed pictures** show the frame covering the instant just before each time (so the first reversed frame is the one before the start).
6. **Auto Ripple, start trims:** the event stays where it began (content trimmed) and what follows moves. Moves ripple the events from the moved events' first start on their own tracks. In All Tracks mode, events that started inside a deleted span stay.
7. **Ignore Event Grouping** is an editor-wide mode stored as a preference, not in the project.
8. **Bypass All Audio FX** applies to playback and renders (what you render is what you hear); the Render dialog says when it is on.
9. **Render As list** follows the specification: MP4, WAV, FLAC, MP3, WMV, AVI, with the three unavailable ones disabled and explained; WebM is no longer listed (still in the engine; can be re-listed).
10. **Snapping and automatic crossfades** moved from the top toolbar to the bottom timeline toolbar (as in VEGAS); quantize and metronome stay on top.
11. **Effect identity** is never taken from a preset name; the one native GUID mapped without an OFX id (legacy Invert) is reported as inferred.

## Known limitations

- Import: only HSL Adjust and Invert are rendered; other native effects, Audio Event/Track FX chains, envelopes, masks, Track Motion and regions are preserved and reported. VEGAS 8 to Pro 12 only.
- Rates whose frames are not a whole number of ticks (rounded frame boundaries) are not implemented yet.
- Not done from the 0.2.0 scope: ordered Audio Event FX processing, the Time Stretch/Compress tool, VEGAS-style track context menus, Window Layouts, the expanded Video Preview toolbar, an output frame rate independent of the project's, MP3 (needs approval of `@mediabunny/mp3-encoder`). See [roadmap.md](roadmap.md).

## Next actions

1. **Owner check** in Chrome, then Edge: `npm install`, `npm run dev`, `http://localhost:5173`. Work on copies.
   - File › Import VEGAS Project: open each of your four `.veg` files. Read the report, filter it, step through a few findings with ‹ ›. Use Locate Media to point each at its media (or any file) and play.
   - In `X Goes Crazy.veg`, compare a few moments with VEGAS (rated events at 9 s, Pan/Crop events, inverted events).
   - Render one imported project: the dialog lists what will not render; tick and render.
   - Timeline toolbar: Ctrl+L and delete/trim/move an event in a row; the ▾ next to Auto Ripple for the modes. Ctrl+Shift+U and move a grouped event alone.
   - Event Properties on a stereo audio event: Channels › Swap, Left Only, Combine.
   - Project Properties › Frame rate › Custom…: 120/1, then 60000/1001.
   - Render As › WAV; check FLAC on your browser.
   - The Audio Track FX window: drag the splitter above the keyframes.
2. Review the decisions above, especially 4, 6, 8, 9 and 10.
3. Approvals needed: `@mediabunny/mp3-encoder` for MP3 renders (optional).
