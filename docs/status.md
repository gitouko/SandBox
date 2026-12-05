# Status and continuation

Updated: 2026-12-05, at the end of the Prototype 0.1.2 session.

## Where things stand

- **Version:** 0.1.2 (`package.json`, About dialog, `.sbx` files record `SandBox 0.1.2`).
- **Base:** GitHub `gitouko/SandBox` at `21b29a8` ("v0.1.1"). The 0.1.2 changes were delivered as files into the owner's working folder and are **not committed or pushed**.
- **Project format 2.** 0.1.2 opens format 1 (0.1.0 and 0.1.1) projects and migrates them on load to exactly what they meant; it saves format 2, which 0.1.0 and 0.1.1 refuse with "saved by a newer SandBox (format 2)" (checked by running the 0.1.1 parser on a 0.1.2 file). Opening never rewrites a file.
- **Dependencies:** npm unchanged (`mediabunny` 1.66.5; `typescript` 7.0.2, `vite` 8.4.1, `@types/node` 24.19.4). New, approved by the owner on 2026-12-05: Signalsmith Stretch (revision `88061fd`) and Signalsmith Linear 0.6.6, MIT, vendored unmodified in `third_party/` and compiled with SandBox's interface into `src/audio/stretch/stretch.wasm` (85 KB, committed) with Zig 0.17.1 (build-time only). See [third_party/README.md](../third_party/README.md). The built site ships `THIRD_PARTY_LICENSES.txt`.
- **Design:** unchanged provisional palette, square corners; the approved 0.1.1 Pan/Crop window is kept and extended. The comprehensive design phase is still ahead.

## What 0.1.2 changed

| Area | Before (confirmed in the 0.1.1 source) | 0.1.2 |
|---|---|---|
| Split keyframes | `splitEvents` kept the keys and moved the right half's offset; the key strip showed only keys inside the event, so the right half often showed only its last key while earlier keys still shaped it | The right half gets an editable key at its first frame holding exactly the animated value (Pan/Crop and animated effects), by exact subdivision: every frame renders identically before and after the cut (pixel-checked) |
| Keyframe strip | Fixed-width percentage strip of the whole event; Linear/Hold only | Shared keyframe view: scroll, zoom to frames, ruler, multi-select, frame-snapped drags (one undo step, Esc cancels), copy/paste/duplicate, typed key times, interpolation menus, a curve of any value sampled from the renderer's evaluator, optional separate cursor |
| Interpolation | Linear, Hold | Linear, Fast, Slow, Smooth, Sharp, Hold, with exact subdivision (`core/anim.ts`) |
| Video FX | Static parameters | Every parameter of HSL Adjust, Invert and Vignette animatable (switches change at keys), same renderer path; preview, playback and export agree |
| Multi-event FX | The panel's + added to all selected video events, but a drop added to the hovered event only and collapsed the selection, and Event FX "Add" added to one event | One rule everywhere (`App.addEffect`): a selected target or no target → every selected video event, each its own instance, one undo step, selection kept; an unselected drop target → that event alone |
| Track order | Context menu only | Drag a track header (insertion line, autoscroll, Esc cancels, one undo step) |
| Numbers | `Number('')` turned an empty field into 0; arrow keys stepped from the rounded display; committing on blur re-entered the rounded display; a slider clicked without moving left a transaction open, refusing every later edit; the project size field turned empty text into 16 px | Validated parsing, exact stepping, no re-commit of displayed text, Esc/cancel revert scrubs, track sliders always close their transaction; typed fields for track level/volume, Event Properties, key times, pitch |
| Event Properties | — | `Alt+Enter`: position, length, source start (slip) for one event and its group; opacity, gain (dB), pitch (semitones, cents) for the selection; mixed values shown as such |
| Crossfades | Derived from the global toggle, so toggling changed every existing overlap | Per-event flags set when an edit creates an overlap; the toggle affects only new overlaps; format 1 migrates to its old meaning |
| Pitch | — | Duration-preserving, integer cents ±2400 per audio event; `=`/`-` semitone, Shift octave, Ctrl cent, Ctrl+Shift reset (with audio selected; otherwise zoom as before); indicators on events; worker processing; strict in export |
| Replace Media | Refused by design (relink only) | Project Media → Replace Media…: one undo step, all event properties kept, Pan/Crop mapped through a reference size, missing streams refused, shorter files only with looping |
| Looping | — | Per asset, exact tick-based wrap for picture, sound and pitch input; animation never wraps; loop marks on events |

## Verification evidence

Environment: Linux, headless **Chrome for Testing 158** with **software WebGL** (ANGLE on llvmpipe), 2 vCPUs, Node 22. Everything below was executed in this session against the final code.

| Check | Result |
|---|---|
| `npm test` | 107 unit tests pass (70 in 0.1.1): easings, exact subdivision (to 1e-9, down to one-tick segments, deletion restores keys), slope continuity, split exactness, effect animation, batch effects, pitch clamping and relative adjustment, crossfade creation rules, format 2 round trip, format 1 migration, validation of every new field, reference-size mapping, slip, replacement planning, number parsing, and pitch through the real WebAssembly (transposition, untouched split bit-identical, no leakage from outside an event, shared runs, determinism, missing audio reported, looping) |
| `npm run check`, `npm run build` | clean |
| `check_v012.py` (68 checks) | all pass: format 2 save/reopen; keyframe view zoom/scroll leave the project untouched; key drag by whole frames as one undo step; Esc revert; multi-select copy/paste keeping spacing; paste over keys refused; typed key time; interpolation menu; split keys with every tested frame pixel-identical; batch FX from the panel, a drop on a selected event, a drop on another event and Event FX "Add"; animated saturation (grey at the first key, identity halfway, last frame clamp, turning off keeps the cursor values); track drag (Esc, move to top, events untouched, compositing order follows); numeric fields; Event Properties (mixed, pitch, dB gain, linked position); pitch keys; crossfades kept when the toggle changes; Replace Media (refusal without a picture, aspect note, all properties kept, reference size, undo/redo exact, shorter file only with looping, looping saved); pitch in the worker during playback; renders: +7 st tone at 330.03 Hz (expected 329.63, +2.1 cents), duration and position kept, 90 notes of 33 ms at ±12 st none silent; a 1 s clip looped under 3 s: 90 frames repeating each second, 330 Hz sound in every repeat; keyframe view at 1.5× backing store; no rounded corners; no console errors |
| `check_owner_project.py` with `test 0.1.1.sbx` (19 checks) | opens with only the format 2 defaults added, relinks, thumbnails and waveforms, scrubs 304 frames, plays, edits undo exactly and redo, saved copy (format 2) reopens identical; **render** 1920×1080 H.264 High 60 fps, 304 frames, 5.066667 s, stereo 48 kHz, decodes cleanly |
| Owner render vs `baseline-test 0.1.1.mp4` (the owner's Windows render) | picture: per-frame mean absolute difference median 1.46/255, max 5.42/255 (0.1.1 code in this environment: 1.46 and 5.43); audio aligned at 0 samples, SNR 24.4 dB (owner AAC, here Opus) |
| 0.1.2 vs 0.1.1 on the same machine | the preview compositor renders all 304 frames of the owner project **pixel-identically**; decoded audio of the two renders is **bit-identical**. The H.264 streams differ by up to 1.7/255 mean per frame because this software encoder does not reproduce byte-identical output from run to run |
| `check_export.py` (12), `check_lifecycle.py` (16), `check_integrity.py` (19), `check_pancrop.py` (47, at 1× and 1.5×) | all pass with the 0.1.1 owner fixture |
| `check_effects.py` (new runner for `tests/browser/effects.html`) | 13/13 within tolerance, including an animated vignette between keys (max 5/255 at the ill-conditioned HSL case, as before) |
| `check_features`, `check_timeline`, `check_rotation`, `check_sync_scale` | all results true; the crossfade midpoint equals the average of the two clips within 0.5/255 (`check_features` now isolates each clip by clearing its crossfade flags, since the toggle no longer removes existing crossfades); A/V sync 0.0 ms; rotation vs ffmpeg ~8/255 as before |

### Pitch measurements (`node tests/bench/pitch.ts`, Node on this VM)

| Measure | Result |
|---|---|
| Pitch error, sines 82 Hz–1.6 kHz, ±1 cent to ±2 octaves | mean 1.4 cents; worst 10.8 cents (349 Hz down 2 octaves); within ±1 octave the worst seen was 9 cents (82 Hz down an octave). Signalsmith's default configuration measured about 4 cents mean, 20 cents worst |
| Duration and timing | output length always equals input; 150 ms latency compensated; burst onsets within 1 ms of the input |
| Stereo | identical channels stay within −62 dB of each other |
| Short notes vs an ideally shifted harmonic tone (spectral similarity, level) | one 60 fps frame 0.966, −0.6 dB; 33 ms 0.986, −0.4 dB; 100 ms 0.995; 500 ms 0.961 |
| Owner's speech (fredcrazy.mp4, the project's own intervals) | spectral centroid moves by the expected ratio (×0.48–0.50 at −12 st, ×1.44–1.53 at +7 st, ×1.94–2.03 at +12 st); level 0.8–2 dB lower (phase vocoder) |
| Cost | 30 s stereo in 1.5 s (20× real time); a 33 ms stereo note about 10 ms (the 150 ms latency dominates); results bit-identical on repeat |

### Performance (this VM, software WebGL; says nothing about the RTX 4070)

| Measurement | 0.1.1 | 0.1.2 |
|---|---|---|
| Render of the owner project (304 frames 1080p60) | 8.4 fps | 8.2–8.6 fps over two runs (same within noise) |
| Mixing 10 simultaneous 44.1 kHz events, per 2048-sample block | 2.5–3.9 ms | 2.1–2.3 ms (same path for zero pitch) |
| Pan/Crop evaluation per event per frame | 80–200 ns | 30–170 ns (up to 1,000 keys, all curves) |
| Event FX refresh with keyframe view and curve, 500 keys | — | median 3.1 ms; p90 16–28 ms over two runs |
| Timeline with 10,000 events: redraw median / p90 | 0.7 / 4 ms fitted, 0.2 / 0.6 ms zoomed | 0.8–0.9 / 2.7–8.6 ms fitted, 0.3 / 0.5–0.6 ms zoomed (two runs; the fitted p90 is noisy on this 2-vCPU VM) |

## Not verified

- Anything on the owner's hardware (Dell G16, RTX 4070, Windows 11, Chrome and Edge): real-GPU playback and export speed, 1080p60, effects parity on the GPU, AAC encoding, 30-minute endurance (now including pitched audio).
- **Pitch quality by ear.** All results above are measurements; nobody has listened. Short vocal and musical samples, percussion and extreme transpositions need listening on the owner's material.
- Whether real Chrome/Edge let the page take Ctrl+= and Ctrl+- from browser zoom while audio events are selected (headless Chrome delivered and the page prevented them). Non-US keyboard layouts.
- Real File System Access pickers and permission prompts for Replace Media (stubbed here).
- Touch or pen input; screen readers.

## Decisions made without explicit owner guidance

1. **Pitch configuration:** 150 ms blocks with an eighth-block hop instead of Signalsmith's 120 ms quarter-hop default (measured: less pitch error, same pre-echo, better short notes). Tonality limit 8 kHz as in Signalsmith's web release.
2. **Gated pitch processing:** each run hears only its own audio (silence around it). Contiguous events with the same media, pitch and alignment form one run, so untouched splits are exact; anything else is processed on its own.
3. **Long pitched events** are processed from their start in a worker; playback that starts deep inside one is silent for that event until processing reaches the playhead (export always waits). About two minutes of processed stereo are kept.
4. **Curves** use BananaV's formulas for the six VEGAS interpolation types; no VEGAS parity is claimed.
5. **Subdivision rules:** a new key never changes the motion; editing a key's values keeps the curve shapes on both sides; choosing an interpolation starts a whole curve.
6. **Effect animation:** all parameters per key; "Animate" puts the first key at the event's start; turning it off asks for confirmation when there are keys and keeps the values at the cursor.
7. **Keyframe editing:** paste and moves never overwrite keys (a paste onto keys is refused with a message); keys stay inside the event; the keyframe cursor edits the last frame when the timeline cursor is past the event.
8. **Crossfade flags are per side** (like VEGAS's fade-in/fade-out per event). In three-way overlaps a new overlap's setting applies to that side of the event for its other overlaps too.
9. **Replace Media:** the file becomes a new asset (undo switches back instantly); a different aspect ratio fits the new picture inside the old picture's area (bars where it does not fill); the replacement must have the streams in use; a shorter file only with looping; looping is per asset with the file's full duration as period.
10. **Pitch keys** take `=`/`-` only while audio events are selected; otherwise they zoom as before, and Ctrl+=/- remain browser zoom.
11. **Event Properties** timing applies to one event and its group at a time (several separate events would be ambiguous).
12. **Track dragging** starts from the header area, never from its buttons, fields or slider.

## Known limitations

- Pitch: phase-vocoder character (slight smearing of very short or percussive sounds, 0–2 dB level loss), up to about 10 cents error on very low notes shifted far, waveforms show the unshifted source, no pitch automation or formant control.
- The keyframe curve shows one value at a time; there are no Bézier handles or motion paths.
- Replaced media keeps the previous file attached for the session (for undo); its decoded frames and audio are dropped.

## Next actions

1. **Owner check (about 30 minutes).** In the project folder: `npm install`, `npm run dev`, open `http://localhost:5173` in Chrome, then in Edge:
   - Open `test 0.1.1.sbx`, reconnect `fredcrazy.mp4`: everything as before; Save As writes a format 2 copy (keep the original).
   - Double-click an animated event: scroll and zoom the keyframe view, drag keys, try every curve and watch the graph; split an animated event mid-motion and check the new half starts with a key and the motion is unchanged.
   - Select several clips, add Invert from the Video FX tab; animate an effect.
   - Drag a track header; press Alt+Enter on an event.
   - **Pitch:** select audio events and press `=`, Shift+=, Ctrl+=, Ctrl+Shift+= (check the browser does not zoom); listen to short notes, speech and music at ±1, ±7, ±12, ±24 semitones; render and listen again.
   - Replace `fredcrazy.mp4` with a clip of another size, and with a clip shorter than 2 s (looping); undo and redo.
   - Render MP4 and compare with `test 0.1.1.mp4`.
   - Open `/tests/browser/effects.html` and `/tests/browser/export.html` (after `sh tests/e2e/make_media.sh` in Git Bash or WSL).
   - Leave a project with pitched audio playing in a loop for 30 minutes and watch the tab's memory (Shift+Esc).
2. Review the decisions above.
3. Then the separate design phase (palette, typography, icons, workspace layout) before any interface reconstruction.
