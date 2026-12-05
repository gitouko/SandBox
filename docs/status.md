# Status and continuation

Updated: 2026-12-05, at the end of the Prototype 0.1.1 stabilization session.

## Where things stand

- **Version:** 0.1.1 (`package.json`, About dialog, `.sbx` files record `SandBox 0.1.1`). The `.sbx` format is unchanged (version 1); 0.1.0 projects open as they are, and 0.1.0 can open 0.1.1 projects.
- **Base:** GitHub `gitouko/SandBox` at `91b6adf` ("prototype v0.1"). The 0.1.1 changes were delivered as files into the owner's working folder and are **not committed or pushed**.
- **Dependencies:** unchanged: `mediabunny` 1.66.5 (runtime), `typescript` 7.0.2, `vite` 8.4.1, `@types/node` 24.19.4 (development). No new dependency was added.
- **Design:** application chrome is square everywhere (owner requirement). The colors are the provisional 0.1.0 ones until the separate, owner-approved design phase.

## What 0.1.1 changed, and why

| Area | Confirmed cause (reproduced in 0.1.0 before fixing) | Change |
|---|---|---|
| Render cancel and failures | Mediabunny closes its target on cancel. With a picked file, that `close()` **committed the partial file over the destination**, so the "partial file was discarded" message was false. Encoder failures did the same; failures before the render loop never released the file. | Writes go through a proxy stream; the file is committed only after finalizing and aborted on any failure or cancel. Reproduced and fixed in `tests/browser/export.html`. |
| Render correctness | `buildFrame` caught decode failures and left the layer out, so media that became unreadable halfway rendered "successfully" with missing picture. Audio the browser could not decode was dropped silently; offline media was only checked in the dialog. | Strict export mode with named errors (file and timecode); a preflight refuses offline media and undecodable streams; a render without sound needs explicit confirmation when there is no audio encoder; one render session at a time. |
| Unsaved work | Protection required `projectEnd > 0`, so imports and settings in an empty project were unprotected. A save marked the project clean when its write finished, even after newer edits, and a save finishing after another project opened attached that project to the old file. | Dirty = "current project is not the object last saved" (immutable model); saves mark exactly their snapshot; saves are serialized; async work checks a project session. Autosave flushes when the page is hidden or closed. |
| Thumbnails and waveforms | Requests made while media was offline cached `null`; `release()` returned early for offline assets so attaching never invalidated them; the timeline and Event FX window kept their own caches by asset id. | `MediaLibrary` owns thumbnails and peaks per media generation; nothing is cached while offline; decoders, frames, PCM and textures are keyed by generation, so stale results are discarded. |
| Relinking | A file was accepted by name and size alone, or with different content if type and length matched. | Size + fingerprint + stream metadata must match; different files are refused (a deliberate replacement workflow is deferred). |
| Pan/Crop window | Each edit rebuilt the window's DOM. During a box drag the canvas was replaced after the first move, the drag died, and **the undo transaction never closed** (later edits were silently refused). The 220 × 124 px workspace scaled with the box, so the mapping changed during a drag; clicking outside the box rotated. | Resizable, maximizable window; a new workspace (camera separate from the event, gestures captured at start, eight handles, rotation handle, snapping, axis constraints, current source frame, flip-aware orientation mark). Values update in place; no rebuild while an edit is open. |
| Rotated letterbox in the preview | `fromObject` dropped a rotated box's letterbox on the first direct manipulation. | Letterbox kept exactly: as crop at quarter turns, dropped only where it hides nothing, otherwise the box keeps its shape (window stays, picture moves inside). |
| Audio resampling | 4-point Hermite: images of 10/15 kHz content in 44.1 kHz sources at −26/−14 dBc in a 48 kHz mix. | 32-tap Kaiser-windowed sinc: spurs ≤ −78 dBc to 20 kHz; +18 % mixing cost. |
| Audio cache | LRU could evict chunks in use when many sources play at once (dropouts). | Chunks used in the last 2 s are never evicted. |

## Verification evidence

Environment: Linux, headless **Chrome for Testing 158** with **software WebGL** (ANGLE on llvmpipe), 2 vCPUs. Everything below was executed in this session against the final code.

| Check | Result |
|---|---|
| `npm test`: 70 unit tests (adds letterbox preservation, relink identity, resampler image rejection) | pass; the new letterbox and resampler tests fail on the 0.1.0 code |
| `npm run check`, `npm run build` | clean |
| `tests/browser/export.html` (12 scenarios via `check_export.py`) | all pass: normal render (`write,close`), black empty region, unequal stream lengths, VFR source, unreadable media → named error and destination untouched, cancel → `abort`, encoder setup and configuration failures, write failure, undecodable audio and offline media refused. Run against 0.1.0, 6 of the 11 scenarios it supports failed (destination replaced on cancel and on an encoder failure, a partly unreadable source reported as success, undecodable audio and offline media rendered silently or blank) |
| `check_lifecycle.py` (16 checks) | thumbnails/waveforms after import, same-session reopen with automatic handle reconnection, reload + restore, offline open then manual relink, Event FX source frame; same-name same-size different-content file refused; stale relink after a project switch attaches nothing; replaced media never shows the old thumbnail; 12 reopen/relink cycles: JS heap 8.2 → 8.4 MB |
| `check_integrity.py` (19 checks) | import or settings in an empty project are unsaved; New asks; save racing an edit keeps the edit unsaved and writes the snapshot; a save finishing after another project opened does not adopt it; two saves run in order; undo to the saved state is clean; hiding/closing the page flushes the autosave; restored autosave is unsaved; one render session, flag cleared on Esc |
| `check_pancrop.py` (47 checks at 1× and 1.5×) | window resize, maximize/restore, persistence-free of the project and history, stays reachable in a smaller viewport; backing store = CSS size × devicePixelRatio; wheel zoom and panning never change the event; move/resize/rotate are one undo step each and keep their canvas; centered and Alt-anchored resizing; Esc cancels; a selection change mid-drag doesn't redirect it; typed values sync; rotated letterbox kept under a preview drag; no element has rounded corners |
| `check_owner_project.py` with `test.sbx` + `fredcrazy.mp4` (17 checks) | opens unchanged (4 tracks, 49 events), relinks, thumbnails and waveforms, scrubs all 152 frames, plays, 5 edits undo exactly to the original and redo, saved copy reopens identical; **render**: 1920×1080 H.264 High 30 fps, 152 frames, 5.066667 s, stereo 48 kHz, decodes cleanly in ffmpeg |
| Owner render vs the 0.1.0 render (`test.mp4`) | picture: per-frame mean absolute difference median 1.62/255, max 4.83/255 (encoder differences, no missing or shifted frames); audio: aligned at 0 samples, SNR 24.4 dB (0.1.0 used AAC and Hermite, this run Opus and the new resampler) |
| Existing checks `check_features`, `check_timeline`, `check_rotation`, `check_sync_scale` | all results true; A/V sync 0.0 ms; rotation vs ffmpeg ~8/255 as before |
| GPU vs CPU effects (`effects.html`) | 12/12 pass (max 5/255 at the ill-conditioned HSL case, as before) |
| Console errors | none, except Mediabunny's deliberate unhandled prefetch read errors in the simulated unreadable-file scenario |

## Performance (this VM, software WebGL; says nothing about the RTX 4070)

| Measurement | 0.1.0 | 0.1.1 |
|---|---|---|
| Render of `test.sbx` (152 frames 1080p), two runs each, twice | 8.1–8.5 fps | 8.3–8.6 fps |
| One Pan/Crop value change + workspace refresh, Event FX open (median / p90) | 4.1 / 6.7 ms (full window rebuild) | 2.0 / 3.9 ms |
| Pan/Crop workspace redraw at 1.5× | — | 0.2 ms JS |
| Mixing 10 simultaneous 44.1 kHz events, per 2048-sample block | 1.92 ms (4.5 % of real time) | 2.26 ms (5.3 %) |
| Timeline with 10,000 events: redraw median / p90 | — | 0.7 / 4 ms fitted, 0.2 / 0.6 ms zoomed |

## Not verified

- Anything on the owner's hardware (Dell G16, RTX 4070, Windows 11, Chrome and Edge): real-GPU playback, export speed, the effect parity page, 1080p60, two 1080p30 layers, three effects, 30-minute endurance.
- AAC encoding (this Chrome has no AAC encoder; the owner's 0.1.0 render shows that Windows Chrome has one).
- Audible playback quality and the 0.4 s mix lead by ear; real touch/pen pointer cancellation; screen readers.
- The real File System Access save picker and permission prompts (stubbed with origin-private files here).

## Decisions for the owner

1. **Automatic crossfades like VEGAS** (only new overlaps change when the toggle changes). VEGAS creates fades on events when an overlap is made. SandBox derives every crossfade from the global toggle, so matching VEGAS needs per-overlap state in `.sbx`. Options: (a) keep the current behavior; (b) store a per-event "crossfades in" flag set when an overlap is created or changed, written only when it differs from the project setting; projects using it would be format version 2 and 0.1.0/0.1.1 would refuse them; older files open unchanged. Recommendation: (b), when the format next changes anyway.
2. **Rotated letterbox under direct manipulation:** currently the window stays put while the picture moves inside it (exact, no format change). Moving the window with the picture needs a per-keyframe mask in the format (same compatibility trade-off).
3. **Replacing a file deliberately** (different content under an asset) is refused; a replacement workflow with acknowledgement is deferred.

## Next actions

1. **Owner hardware check (about 20 minutes).** In the project folder: `npm install`, `npm run dev`, open `http://localhost:5173` in Chrome, then in Edge:
   - Open `test.sbx`, reconnect `fredcrazy.mp4`, check thumbnails and waveforms appear; close the tab and reopen: they must come back.
   - Double-click an event: resize/maximize the Event FX window, drag, resize and rotate the box, Esc during a drag, Ctrl+Z after each.
   - Play `test.sbx` and a 1080p30 and a 1080p60 source; note the preview stats line (ms, dropped frames). Try two 1080p30 layers with all three effects.
   - Render MP4 to an existing file and cancel halfway: the old file must be unchanged. Render fully: check AAC audio and compare with `test.mp4`.
   - Open `/tests/browser/effects.html` and `/tests/browser/export.html` (after `sh tests/e2e/make_media.sh` in Git Bash or WSL) and note any failures.
   - Leave a project playing in a loop for 30 minutes and watch the tab's memory in Task Manager (Shift+Esc).
2. Decide the three questions above.
3. Then the separate design phase (palette, typography, icons, workspace layout) before any interface reconstruction.
