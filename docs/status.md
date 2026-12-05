# Status and continuation

Updated: 2026-12-05, at the end of the Prototype 0.1.3 session.

## Where things stand

- **Version:** 0.1.3 (`package.json`, About dialog, `.sbx` files record `SandBox 0.1.3`).
- **Base:** GitHub `gitouko/SandBox` at `2abc6cb` ("v0.1.2"). The 0.1.3 work is committed on a local branch `v0.1.3-work` in the agent's workspace and delivered as files into the owner's working folder. **Nothing was pushed, merged or published.**
- **Project format 3.** 0.1.3 opens format 1 (0.1.0, 0.1.1) and format 2 (0.1.2) projects and migrates them on load to exactly what they meant; it saves format 3, which 0.1.2 refuses with "saved by a newer SandBox (format 3)" (checked by running the 0.1.2 parser on a 0.1.3 file). Opening never rewrites a file, and saving over a file opened in an older format asks first.
- **Dependencies:** unchanged (`mediabunny` 1.66.5; `typescript` 7.0.2, `vite` 8.4.1, `@types/node` 24.19.4; vendored Signalsmith Stretch and Linear as in 0.1.2). No new or upgraded dependency.
- **Design:** unchanged provisional palette, square corners; the approved Pan/Crop window is kept. New UI (organizers, chain bar, keyframe hierarchy, transition and time-selection dialogs) uses the existing tokens and controls.
- **Roadmap** (0.1.4 compositing modes, 0.2.0 `.veg` import, 0.2.x FX expansion, scripting, custom effects): recorded in [roadmap.md](roadmap.md), nothing implemented.

## What 0.1.3 changed

| Area | Before (0.1.2) | 0.1.3 |
|---|---|---|
| Effect chain | Pan/Crop always first, effects after it in frame space | Pan/Crop is a chain item (`panCropIndex`): effects before it process the upright source in source pixels, effects after it the placed frame. Reorder by dragging (insertion line, Esc cancels) or Alt+Left/Right, one undo step; bypass, removal and reordering keep animation and position. Older projects keep Pan/Crop first and render identically |
| Effect animation | One key list per effect holding every parameter | One channel per parameter (`anim[id]`), own times and curves; writing at the cursor touches only changed parameters; format 2 keys migrate to identical channels |
| Keyframe view | One lane and one curve per open tab | A VEGAS-like hierarchy for the whole event: generator, Pan/Crop and each effect in chain order, expandable into parameters and components, each row with its keys, its curve from the renderer's evaluator, a typed value and an animation toggle; parent rows act on their children's keys; shared ruler, scroll and zoom, vertical scrolling |
| Components | A Video FX list | Organizers for Video FX, Audio FX, Transitions and Media Generators (15 components with stable ids, categories, descriptions, presets with real previews, search, favorites kept by the browser); apply by double-click, Enter, Apply or drag-and-drop with the multi-event rules |
| Pitch | `=`/`-` keys, Event Properties, event context menu | Context-menu entries removed (keys, Edit menu and Event Properties kept); Pitch Shift presets in Audio FX set the same `pitch` property (no second processing stage) |
| Crossfades | Per-event flags (`crossfadeIn`/`crossfadeOut`), linear dissolve | One relationship per overlap (`crossfadeFrom` on the later event); deterministic ownership: each video event owns one fade-in (crossfades and entrance fade, from the track picture below) and one exit fade |
| Transitions | — | Dissolve, Linear Wipe, Clock Wipe, Iris, Push, Slide, with parameters and one of the six curves; dropped on a fade, an overlap, a cut (converted to a centered overlap as far as media allows, linked audio follows) or a free edge (entrance/exit fade); properties dialog with typed duration; selection-wide application |
| Generated media | Text events | Titles & Text, Solid Color, Color Gradient (linear/radial), Checkerboard, Shapes (rectangle/ellipse), animatable (text excepted), 5 s by default, independent when duplicated, cached textures, GPU and CPU reference |
| Time selection | — | Ruler selection [start, end): drag to create, drag edges or the bar to change, Shift+click to extend, typed start/end/length, snapping, no undo entries, saved as session information; loop playback (Q, View menu, preview button) with picture and sound in sync and animation at project time |
| Rendering | Whole project | Also the time selection alone, evaluated in its project context with output timestamps from zero; all render protections apply |
| Format | 2 | 3, with migration from 1 and 2 and validation of every new field; still data only |

## Verification evidence

Environment: Linux, headless Chrome for Testing with **software WebGL** (SwiftShader), 2 vCPUs, Node 22. Everything below was executed in this session against the final code unless marked otherwise.

| Check | Result |
|---|---|
| `npm test` | 139 unit tests pass (107 in 0.1.2). New: parameter definitions and channels (sanitizing, independent keys, writes touching only changed parameters, exact grouped-key migration), chain order (moves, removal keeping Pan/Crop's place, legacy order), transitions (ownership in three-way overlaps, containment, entrance and exit fades, splits inside transitions, deletes, centered cut conversion limited by media with linked audio, typed durations, drop placement rules, selection-wide application, sanitizing), generators (reference pixels, defaults, sanitizing), selected-region frame and sample ranges (60 fps 1–3 s → frames 60–179, 96,000 samples; NTSC rounding), format 3 round trip and validation, format 1 and 2 migration including a three-way flag case |
| `npm run check`, `npm run build` | clean |
| `check_effects.py` (GPU vs CPU reference) | 39/39 cases within tolerance: effects as in 0.1.2 (max 5/255 at the ill-conditioned HSL case), effects after and before Pan/Crop and mixed (≤ 0.84/255), the two orders of a vignette differ as they should (222 levels), five generator cases (≤ 0.5/255), Dissolve and every wipe, push and slide variant as entrance and exit transitions (≤ 0.70/255) |
| `check_v013.py` | 45 checks pass: format 3 save/reopen with the time selection; chain drag before Pan/Crop (Esc cancels, one undo step, keyframes kept, the frame changes by up to 132 levels after zooming the Pan/Crop, undo restores it exactly; with this event's near-full-frame Pan/Crop both orders agree within 2 levels), Alt+Right; the hierarchy rows; a typed value keys only its parameter; a parent-row drag moves all 8 channels in one undo step; collapse/expand; a split at a crossfade's start: every channel of the right half keyed at its first frame and 7 tested frames identical; organizer search, favorites (kept after reload), Pitch Shift twice still +12 st, a dragged preset on an unselected event; all five generators from presets, solid red exactly red, gradient 0→128→255, an edited duplicate green while the original stays red, save/reopen; a Linear Wipe dropped on a cut makes a centered 1 s overlap, a typed 2 s duration recenters it, halfway the hard wipe splits the frame exactly; a cut between clips becomes an overlap with linked audio following both edges; ruler selection (frame-snapped, no undo step), a click still moves the cursor, loop playback stays inside 1–3 s and wraps; region renders (below); no pitch commands in the event context menu, `=` still works; no console errors |
| `check_v012.py` (0.1.2 features, updated for the 0.1.3 interface) | 68 checks pass after updating it for the new interface (organizer instead of the old FX list, hierarchy coordinates, effect channels, format 3, event ids of the 0.1.2 fixture): keyframe drag/Esc/copy/paste/typed time/interpolation, split keys with identical pixels, batch effects from every entry point, animated saturation (grey at the first key, identity halfway), track dragging, numeric fields, Event Properties, pitch keys, crossfade toggle, Replace Media (refusal, aspect note, reference size, undo/redo, looping, save), pitch through the worker and renders (330.03 Hz for an expected 329.63 Hz; 90 notes of 33 ms none silent), 1.5× keyframe view, no rounded corners, no console errors |
| `check_legacy.py` (0.1.2 build vs 0.1.3 on the owner's projects) | all pass: the paused preview at full quality renders every one of the 304 frames **bit-identically** in 0.1.2 and 0.1.3 for `test 0.1.2.sbx`, for `test 0.1.1.sbx` (which is the same project saved by 0.1.2) and after replacing `fredcrazy.mp4` with `funny rage 2020 480p.mp4` through the Replace Media dialog; full renders decode to **bit-identical audio**, and pictures within the software encoder's run-to-run variation (median 0.41/255, max 1.85/255; two renders by the same build differ by up to 1.87/255); against the owner's 0.1.2 renders: median 1.61/255 (max 3.65) for the project and 1.04/255 (max 4.93) for the replaced-media render, audio aligned at 0 samples (SNR 20.4 and 27.8 dB: the owner's AAC against this browser's Opus) |
| `check_format1.py` (format 1 projects made by the 0.1.1 build) | 14 checks pass: format 1 projects saved by 0.1.1 with the crossfade setting on and off open, relink, migrate to exactly the 5 partial overlaps (on) or none (off), and render the same: every 3rd preview frame of 12 s identical (120/120 each), decoded audio of the renders identical, pictures within encoder variation (max 1.30/255) |
| `check_owner_project.py` with `test 0.1.2.sbx` | 17 checks pass: opens with only the format 3 representation changed, relinks, 4 tracks and 49 events (24 audio, 16 pitched) intact, thumbnails and waveforms, scrubs 304 frames, plays on the audio clock, edits undo exactly and redo, a saved format 3 copy reopens identical; **render** 1920×1080 H.264 High 60 fps, 304 frames, 5.066667 s, stereo 48 kHz (Opus here: this browser has no AAC encoder), decodes cleanly, matches the owner's render frame by frame and in audio |
| `check_export.py`, `check_lifecycle.py`, `check_integrity.py`, `check_pancrop.py`, `check_features.py`, `check_timeline.py`, `check_rotation.py`, `check_sync_scale.py` | all pass: export 12, lifecycle 16, integrity 19 (after making one check wait for the title, which updates on the next animation frame), Pan/Crop 47 at 1× and 1.5×; features and timeline all true (crossfade midpoint the average of the two clips); rotation vs ffmpeg ~8/255 as before; A/V sync 0.0 ms; 10,000 events (below) |

### Selected-region rendering

Owner project (60 fps), selection 1–3 s, rendered through the dialog's Range option: 120 frames, 2.000 s, first timestamp 0. Each frame matches frame 60 + i of a full render of the same project (mean absolute difference median 0.70/255, max 1.77/255: encoder differences only), and the region's audio, pitched events included, is the full render's 1–3 s (aligned at 0 samples, 30 dB SNR through two Opus encodes: this browser has no AAC encoder). A 29.97 fps project's 1 s selection renders 30 frames (1.001 s). The renderer hands the encoder exactly the region's samples (96,000 here, unit-tested); the Opus stream this browser writes decodes to 96,648 because of the encoder's 6.5 ms priming and final-frame padding, which the MP4 does not mark for trimming (the same in every render, before 0.1.3 too).

### Performance (this VM, software WebGL; says nothing about the RTX 4070)

| Measurement | 0.1.2 | 0.1.3 |
|---|---|---|
| Render of the owner project (304 frames 1080p60), two runs each, alternating | 6.46, 6.51 fps | 6.49, 6.74 fps |
| Paused preview of the owner project at full quality, CPU time per frame (median / p90, 152 frames) | 21.1 / 64.8 ms | 22.6 / 53.3 ms |
| 1280×720 clip at full 1080p quality, per frame (median / p90): no effects; HSL+Invert+Vignette after Pan/Crop; the same before Pan/Crop; before, zoomed in 2×; before, shown at half size | — | 79.9 / 119.8; 64.2 / 119.3; 62.2 / 93.2; 69.7 / 101.3; 67.3 / 101.3 ms (no measurable cost of processing before Pan/Crop here; decode and upload dominate) |
| Frame at full quality including GPU completion and a 1080p read-back (median): two generated pictures at a cut; inside a Dissolve; inside a Linear Wipe, Clock Wipe, Iris, Push, Slide | — | 80; 154; 214, 233, 219, 235, 236 ms (the read-back is about 75 ms of each; a wipe adds two full-frame passes, which software GL makes visible) |
| Generators at full quality incl. GPU and read-back (median): static (cached); animated gradient, checkerboard, shapes (a new texture every frame) | — | 82; 105, 115, 109 ms |
| Keyframe hierarchy with 500 keys over Pan/Crop and 8 vignette parameters, 23 rows: refresh + draw (median / p90) | — | 4.1 / 8.2 ms |
| Timeline with 10,000 events: redraw median / p90 | 0.8–0.9 / 2.7–8.6 ms fitted, 0.3 / 0.5–0.6 ms zoomed | 0.8 / 3.5 ms fitted, 0.3 / 1.1 ms zoomed (edit one event 1.1 ms, split 5.1 ms, serialize 14.9 ms) |

### Pitched audio deep in long events (investigation, `measure_pitch_seek.py`)

One 180 s event at +700 cents; before each measurement the decoded and processed audio was dropped (a cold start, as after opening a project):

| Playback started at | First processed audio after | Audio at the playhead after |
|---|---|---|
| 0 s, 10 s, 30 s | 3.0–3.1 s | 3.0–3.1 s |
| 60 s | 3.0 s | 4.1 s |
| 120 s | 3.0 s | 8.3 s |
| 170 s | 3.1 s | 11.2 s |

- Cause: a pitched run is processed from its start (that is what keeps splits bit-exact and playback equal to export), and before processing starts its whole source range is decoded (about 3 s here for 180 s of AAC). Processing then runs at about 13.6× real time in the worker on this VM, so the wait grows with the depth: roughly decode time + depth ÷ 13.6. The playhead plays the event silent until then (the preview says "preparing audio…"); export always waits.
- Loop playback over 2 s deep inside the event reused the processed run: no run was created during 6 s of repeats, and no audio was reported missing.
- Not changed in 0.1.3. A fix that keeps playback equal to export would process long runs in fixed chunks from the run start (each with a fixed pre-roll from the previous chunk, joined identically in playback and export) and decode only the chunks needed, so a deep seek would cost one chunk instead of everything before it. It changes the processed sound slightly at chunk joins (deterministically), so it is an owner decision; see Next actions.

### Robustness fixes found by these measurements

- A transition given with missing parameters (possible only through the app's programmatic interface, not the organizer) reached the renderer incomplete, threw, and left the paused preview frozen. Transitions are now sanitized wherever they enter a project (`setTransition`, unit-tested), and a failing preview frame is reported in the console without stopping later frames.

## Not verified

- Anything on the owner's hardware (Dell G16, RTX 4070, Windows 11, Chrome and Edge): real-GPU playback and export speed at 1080p60 with transitions, generators and effects before Pan/Crop; effect, transition and generator parity on that GPU (`tests/browser/effects.html` checks it there); 30-minute endurance.
- AAC encoding (this browser has none; renders here used Opus) and the owner's browsers' handling of the audio encoder's priming and padding.
- Listening: pitch quality, the Pitch Shift presets, crossfade audio around converted cuts.
- VEGAS parity of the transitions (their look follows their descriptions; no numerical comparison with VEGAS output), of the organizer behaviour and of the keyframe hierarchy.
- Real operating-system drag-and-drop between windows (the checks use the browser's HTML drag events), real File System Access pickers (stubbed), touch, screen readers.
- A format 1 project from the owner: the owner's fixtures are format 2, so format 1 behaviour was checked with format 1 projects made by the 0.1.1 build from synthetic media.

## Decisions made without explicit owner guidance

1. **Pitch commands** were removed from the event context menu only; `=`/`-`, the Edit menu and Event Properties keep them.
2. **Transition ownership:** a video event's fade-in (its crossfades and entrance fade) mixes from the picture already on the track below it to the event, with the event's transition; its exit fade mixes from the event over that picture to the picture alone. When both are active, entrance first, then exit. So every window has exactly one owner, in three-way overlaps and containment too.
3. **Crossfades are per pair** (`crossfadeFrom` on the later event) instead of per-side flags; formats 1 and 2 migrate to exactly what they rendered.
4. **Splits and transitions:** both halves keep the crossfade relationships (references to the split event extend to its right half) and the transition styles; the entrance fade stays on the left half and the exit fade on the right half. A split outside a fade window changes nothing. A split *inside* a crossfade's overlap re-evaluates it by the same rules as 0.1.2: a half that now lies inside the other event is contained (drawn on top, no crossfade) and the remaining partial overlap crossfades over its shorter window, so the picture inside the former transition changes (deterministically; undo restores it).
5. **Default transition length** is 1 s on the frame grid, centered on the cut; when one side has less media the other side takes the rest; when neither can, the drop is refused with the reason.
6. **Organizer drops:** a dropped transition opens its properties unless Shift is held; adding an effect or generator opens the Event FX window.
7. **Generated textures** are rendered at frame size × render scale (preview quality), never larger.
8. **Effects before Pan/Crop** process the upright source at a power-of-two fraction of its size (at most 1/8) that keeps at least one processed pixel per output pixel.
9. **Saving over an older-format file** asks first (Save As keeps the original).
10. **Region rounding:** frames from round(start ÷ frame) to round(end ÷ frame), at least one; audio from the nearest samples of the same times.
11. **Loop playback** started outside the selection starts at its beginning.
12. **Text is not animatable** (its parameters are typed values); every other generator parameter is.
13. **Transition endpoints are exact:** at 0 progress the result is the outgoing picture and at 1 the incoming one, for every kind and setting (Slide Out included).
14. **Organizer search** matches names, categories and descriptions; favorites are kept by the browser, not in projects.
15. **Pitch Shift** sets the pitch of the selected (or dropped-on) audio events; applying a preset twice does not stack.
16. **Entrance and exit transitions are picture-only**; audio crossfades keep equal-power gains, and no audio fades were added.

## Known limitations

- Pitch: as in 0.1.2 (phase-vocoder character, 0–2 dB level loss, up to about 10 cents error on very low notes shifted far), and the deep-seek wait measured above.
- Keyframe curves are the six presets; no Bézier handles or motion paths.
- No compositing (blend) modes, no audio effects besides Pitch Shift, no audio fades for entrance/exit transitions.
- Effects before Pan/Crop see the source picture only (not other events); transitions mix whole track pictures, so an event's exit fade reveals everything below it on its track.
- Replaced media keeps the previous file attached for the session (for undo).

## Next actions

1. **Owner check (about 45 minutes).** In the project folder: `npm install`, `npm run dev`, open `http://localhost:5173` in Chrome, then in Edge:
   - Open `test 0.1.2.sbx`, reconnect `fredcrazy.mp4`: everything looks and sounds as in 0.1.2; Save As writes a format 3 copy (keep the original).
   - Double-click an event with an effect: drag the effect before Pan/Crop and back (watch the picture), expand the rows in the keyframe hierarchy, animate one parameter on its own, drag keys on a parent row.
   - Organizers: search, star a favorite, drag a preset onto an event; select audio events and double-click a Pitch Shift preset.
   - Drop a Clock Wipe on a cut between two clips, change its duration in the dialog, play through it; drop an Iris on a free edge.
   - Insert each generator, animate a gradient's angle.
   - Drag on the ruler to make a time selection, press Q and play: the loop repeats in sync; render the selection and compare with the same part of a full render.
   - Open `/tests/browser/effects.html` (after `sh tests/e2e/make_media.sh` in Git Bash or WSL) and check every row passes on the RTX 4070.
   - Performance on the RTX 4070: play the owner project at Full preview quality (the preview's stats show the draw time and dropped frames); render it (note the time shown); play a 1080p clip with three effects before Pan/Crop and through a Clock Wipe at Full quality; seek 2 minutes into a long pitched event and note how long "preparing audio…" shows.
2. Review the decisions above.
3. Decide on chunked pitch processing for long events (see the investigation), and on audio fades for entrance/exit transitions.
4. Then 0.1.4 (compositing modes) per [roadmap.md](roadmap.md), and the separate design phase before any interface reconstruction.
