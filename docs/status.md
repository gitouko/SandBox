# Status and continuation

Updated: 2026-12-06, at the end of the Prototype 0.1.5 session.

## Where things stand

- **Version:** 0.1.5 (`package.json`, About dialog, `.sbx` files record `SandBox 0.1.5`).
- **Base:** GitHub `gitouko/SandBox` at `45d5025` ("v0.1.3"); 0.1.4 is the local commit `7ac443f` on `v0.1.4-work`. 0.1.5 is committed on top of it on a local branch `v0.1.5-work` in the agent's workspace and delivered as files into the owner's working folder. **Nothing was pushed, merged or published.** Private owner media stays in the git-ignored `tests/e2e/media/`.
- **Built before the owner's hardware testing of 0.1.4**, at the owner's request, so that one round of testing covers both releases (see *Next actions*).
- **Project format 5.** 0.1.5 opens formats 1–4 unchanged in meaning and saves format 5, which 0.1.4 refuses with its "newer SandBox" message. Opening never rewrites a file; saving over an older-format file asks first, and declining saves a copy.
- **Dependencies:** unchanged (`mediabunny` 1.66.5; `typescript` 7.0.2, `vite` 8.4.1, `@types/node` 24.19.4; vendored Signalsmith Stretch and Linear). No new or upgraded dependency and no copied third-party code. The EQ filters use the published coefficient formulas of R. Bristow-Johnson's *Audio EQ Cookbook*, written as SandBox's own code.
- **Mission and release strategy:** [roadmap.md](roadmap.md).

## What 0.1.5 changed

| Area | 0.1.4 | 0.1.5 |
|---|---|---|
| Splits inside transitions | The halves were evaluated as separate events: a split inside a crossfade made the picture jump and could play both events at full gain; a split inside a fade restarted or compressed it | **Split chains**: the right half of a split is marked as continuing the left; while the halves stay joined (adjacent, same source, continuous source time) they are evaluated as the one event they were. Splitting anywhere, inside crossfades, entrance/exit fades, transitions or audio fades, changes no frame and no sample. Moving a half apart ends the chain; moving it back exactly joins it again |
| Long pitched events | A seek deep into a long pitched event waited for everything before it to be processed (13.6 s at 170 s into a 180 s event on this VM) | **Bounded processing** in 8 s chunks, starting at the chunk that is needed: about 3.0 s wait at any depth on this VM. Events up to 8 s are processed exactly as before (bit-identical) |
| Audio Track FX | Gain, Stereo Pan/Balance | + **Parametric EQ**: four bands (low shelf, two peaks, high shelf), each on/off, frequency, gain, width, animatable; playback equals export |
| Compositing | 14 modes (Soft Light, no Difference Squared) | 15: **Difference Squared** added after Difference; Soft Light kept |
| Stability | — | Seeded random-edit test of the core (every reachable state must save and reopen exactly, normalized hierarchy, exact undo) and a seeded random-interaction ("monkey") check through the real interface (no errors, every save reopens exactly, undo/redo all the way) |
| Format | 4 | 5 (split chains, fades of chain members longer than the member, the EQ, Difference Squared) |

## Verification evidence

Environment: Linux VM, headless Chrome with **software WebGL** (SwiftShader), 2 vCPUs, Node 22. Every result below comes from one final run of every suite against the final code. Two checks read internals that 0.1.5 renamed or relabelled builds and were updated: `check_v012.py`'s pitch-worker check (runs now report per-chunk completion; it failed on the old field name, passes on the new one) and `check_format1.py`'s labels; both were run again after the change.

| Check | Result |
|---|---|
| `npm test` | 194 unit tests pass (167 in 0.1.4). New: split continuity (every split position in a scene with crossfades, transitions, entrance/exit fades and audio fades of every curve: identical video layers and audio gains before and after; chains through further splits, moves apart and back, saving), 12 seeded random-edit sequences by default (300 seeds also run once: all pass), the Parametric EQ (peaks reach their gain at their center and none far away, shelves on their side; at 0 dB the sound is exactly unchanged; bit-identical mixing for any block partition, from 3 samples to almost a whole segment, and for region starts mid-segment; joins within 1·10⁻⁴ of one continuous filter run; a split chain on an EQ'd track changes nothing), bounded pitch (chunk joins, results independent of the order chunks are processed in, a one-chunk run equal to 0.1.4's processing, a deep seek), Difference Squared against its formula, format 5 round trip and refusal of format 5 features in older formats |
| `npm run check`, `npm run build` | clean |
| `check_effects.py` (GPU vs CPU reference) | all cases pass; the 15 compositing modes at 80 % Level ≤ 1.9/255 except Dodge 4.4/255 (Difference Squared 1.10/255) |
| `check_v015.py` part A: 0.1.4 → 0.1.5 | a project made and saved by the 0.1.4 build opens unchanged; **40/40 preview frames identical RGB** in 0.1.4 and 0.1.5; saved as format 5 it reopens to exactly itself |
| `check_v015.py` part B: the 0.1.5 features through the interface | **five splits** inside crossfades, fades and transitions (31 right halves continuing, 39 events): **80/80 preview frames identical RGB and an identical mix** before and after, also after saving and reopening; right-clicking the crossfade over a half opens the whole transition (6.800 s); Difference Squared listed after Difference and giving its defined pixels; the Parametric EQ offered for audio tracks, typed band values stored, **+12 dB peak at a 220 Hz tone raises it by 12.00 dB**, an EQ'd stretch of the mix equals the same stretch of a longer mix; no console errors |
| `check_v014.py` part A (owner's `test 0.1.3.sbx`, 0.1.3 build vs 0.1.5) | **all 304 preview frames identical RGB**; full and region renders: decoded audio identical to the 0.1.3 build, pictures within encoder run-to-run variation (median 0.40/255 full, 0.31 region); against the owner's 0.1.3 renders median 1.46/255 (max 3.82) and 1.78 (max 2.81), audio aligned at 0 samples |
| `check_v014.py` part B (the 0.1.4 workflow through the interface) | all pass (71 checks with part A): the format 3 file protected, its copy now format 5; generator states never black; Pitch field; Live Preview; compositing menu, groups, Track FX and Output FX; Gain, Pan and fades in renders; selection; Project Properties and the ruler; markers; metronome; Paste Repeat; scroll and zoom; External Video Preview; snapshots; Recent Projects and Rename; autosave; no console errors |
| `check_v013.py`, `check_v012.py`, `check_owner_project.py`, `check_format1.py` | all pass: 46, 68, 17 and 11 checks. `check_owner_project.py` with `test 0.1.2.sbx`: the render matches the owner's 0.1.2 render frame by frame and in audio. `check_format1.py`: both crossfade settings migrate exactly; every 3rd preview frame of 12 s identical to the 0.1.1 build (120/120 each); rendered audio identical; pictures within encoder variation (max 1.30/255) |
| `check_export.py`, `check_lifecycle.py`, `check_integrity.py`, `check_pancrop.py`, `check_features.py`, `check_timeline.py`, `check_rotation.py`, `check_sync_scale.py` | all pass: export 12, lifecycle 16, integrity 19, Pan/Crop 47; features and timeline all true, no console errors; rotation vs ffmpeg ~8/255 as before; A/V offset 0.0 ms |
| `monkey.py` (random interaction) | seeds 11, 12, 13 × 300 steps: no page or console errors, every periodic save reopens to exactly itself, undoing every step returns the starting project and redoing returns the final one |

### Measurements (this VM, software WebGL; says nothing about the RTX 4070)

| Measurement | 0.1.4 | 0.1.5 |
|---|---|---|
| Seek into a 180 s event at +700 cents, wait until audio is ready at the playhead, depth 0 / 10 / 30 / 60 / 120 / 170 s (`measure_pitch_seek.py`) | 3.13 / 3.04 / 3.05 / 4.75 / 9.62 / 13.64 s | 3.16 / 3.03 / 3.04 / 3.05 / 3.02 / 3.03 s |
| Pitch processing speed (decoded audio cached) | 12.8× real time | 10.5× real time (pre-roll and lookahead: about 9 % more audio processed per chunk) |
| A 2 s loop inside a long pitched event, repeated for 6 s | no new runs; audio was still missing during the repeats (the run was not finished) | no new runs; no audio missing |
| Parametric EQ, one track | — | about 109× real time; mixing a new 4 s segment takes about 30 ms (playback keeps 0.4 s scheduled) |

### Stability pass

- The random-edit test drives inserts, splits, moves, trims, slips, deletions, duplicates, groups, copy/paste and Paste Repeat, pitch, crossfade lengths and toggles, entrance/exit fades and transitions (set and dropped), audio fades, effects, track FX and Output FX, compositing hierarchy and modes, mute/solo, track moves and removal, markers and undo on a project with video, audio and generators, checking after every step that saving and reopening gives exactly the same project. During development the new tests found two problems in the new chain code, both fixed before the final run: fades of chain members longer than the member were shortened when reopened (hence format 5 storing them as they are), and a split half could draw above an event that started after its chain (chain members now stack at their chain's start).
- The monkey check runs seeded random clicks, drags, context menus, menu items, track buttons and shortcuts on the real interface. Seeds 2–7 at 400 steps were run during development and seeds 11–13 at 300 steps in the final run (above).
- Older suites were made version-agnostic (they read the format and app version from the sources) so they can keep checking each release.

## Not verified

- Anything on the owner's hardware (Dell G16, RTX 4070, Windows 11, Chrome and Edge), for 0.1.4 and 0.1.5 alike: GPU parity of the compositing modes (`tests/browser/effects.html`), real-GPU playback and render speed, the External Video Preview on a real second display, real clipboard and save pickers, Rename on a real disk folder, pitch and EQ processing speed on that CPU.
- Listening: the EQ, the pitch chunk joins on real material, metronome, pan laws, fades, Gain automation. Pitch joins were measured on synthetic material (no sample step beyond the signal's own; level through a join within −4…+2 dB of its surroundings).
- VEGAS parity: Difference Squared and the EQ follow the VEGAS manual's descriptions and published formulas; no numerical comparison with VEGAS output.
- AAC encoding (none in this browser; renders used Opus).

## Decisions made without explicit owner guidance

The 0.1.4 decisions stand (1–21 in the 0.1.4 status, kept in git history), except 4 (Difference Squared is now added beside Soft Light) and 21 (fades now continue across a split while the halves stay joined). New in 0.1.5:

1. **What forms a chain:** only halves made by a split in 0.1.5 or later (the `continues` mark). Adjacent continuous events from older files are not joined, so older projects sound and look exactly as before.
2. **Ending a chain:** moving, trimming or slipping a half so it no longer continues the other ends the chain; moving it back exactly rejoins it. Setting a fade length at a cut inside a chain separates the halves there (the user asked for a fade at the cut); choosing a transition type on any member sets it at the chain's edge.
3. **Chain edges:** a chain's entrance (fade, transition, audio curve) comes from its first member and its exit from its last; crossfade windows are those of the whole chains. A member's fade may be longer than the member (up to the chain).
4. **Pitch chunks:** 8 s, 0.5 s pre-roll, 0.25 s lookahead, 30 ms equal-power joins; processing starts at the needed chunk, continues forward, then fills earlier chunks. **This changes the sound of pitched events longer than 8 s slightly around each join** compared with 0.1.4 (inaudible on the test material, but not bit-identical). Events up to 8 s are unchanged (the owner's projects: identical audio).
5. **EQ design:** four bands like VEGAS's Track EQ (low shelf 100 Hz, peaks 400 Hz and 2.5 kHz, high shelf 8 kHz), each on with 0 dB by default (inserting it changes nothing until a gain is set); frequency 20 Hz–20 kHz, gain ±24 dB, width 0.1–4 octaves. Mixed in fixed 4 s segments from the project start with 1 s pre-roll and 20 ms crossfades, so playback, region and full renders agree exactly. It runs in its place in the track's FX chain, between the Gain and Pan stages before and after it.
6. **Difference Squared** sits after Difference in the menu; Soft Light stays (W3C definition).
7. **Format 5** is written for every save; files using none of the 0.1.5 features are still format 5 (0.1.4 refuses them), as with earlier format steps.

## Known limitations

- A chain ends as soon as its halves are moved apart; their transition then changes as in 0.1.4.
- Pitch: phase-vocoder character and small level loss as before; joins every 8 s on long events; about a 3 s wait to start a pitched event on this VM.
- EQ: four bands, no graphic EQ, no analyzer display; an EQ track is processed in 4 s segments (a little more CPU on seeks).
- Compositing is 2D; no 3D track motion, no post-compositing Track FX.
- The External Video Preview needs a click for full screen; display choice needs the Window Management API.

## Next actions

1. **Owner check (about 1½ hours)** in Chrome, then Edge, on the RTX 4070: `npm install`, `npm run dev`, open `http://localhost:5173`. Work on copies of project files.

   *0.1.4 features*
   - Open `test 0.1.3.sbx`, reconnect `fredcrazy.mp4`, play and render: it should look and sound as in 0.1.3. Save: SandBox asks before converting; Cancel writes a copy.
   - Insert a Color Gradient and a Checkerboard, drag their sliders for a while: the preview must never go black. Open Event Properties on an audio event: the Pitch field shows `-23.99` in full; change a value and watch the preview before Apply (Live Preview), then Cancel.
   - Put a generator above a clip, hover over every compositing mode, pick some; make the clip a child of the generator and change the parent composite mode; add Track FX and Output FX.
   - Audio Track FX: Gain and Pan on a track; drag fades on an audio event and listen to each curve.
   - Project Properties › Ruler: 140 BPM, Measures & Beats, grid in eighths; turn on the metronome and play; snap events to the grid (Ctrl+F8) and to markers (M, Shift+F8).
   - Copy an event, Ctrl+B, 8 copies; watch the preview before OK.
   - Selection: Shift-click, Ctrl+Shift-click, marquee, Ctrl+A, Esc. Timeline scroll bars and zoom buttons.
   - View › External Video Preview: move it to the second display (Choose display…), full screen, play.
   - Copy and Save Snapshot; File › Recent Projects after reopening the browser; Rename Project.

   *0.1.5 features*
   - Make two clips crossfade (and an audio crossfade), give one an entrance fade and a transition, play it; then press S at several points inside the crossfade and the fades: nothing should change in picture or sound. Right-click the crossfade over a half: the transition window shows the whole crossfade. Drag a half away and back.
   - Put a long event (a minute or more) on an audio track, set Pitch to e.g. +7 semitones, click deep into it and play: audio should start within a few seconds wherever you click. Listen for anything odd every 8 s.
   - Audio track › Track FX › Parametric EQ: boost a band (+12 dB) and sweep its frequency while playing; render a region and compare with playback.
   - Compositing menu: Difference Squared after Difference.
   - Open `/tests/browser/effects.html` (after `sh tests/e2e/make_media.sh`) and check every row passes on the RTX 4070.
2. Review the decisions above, especially 2, 4 and 5, and the 0.1.4 decisions 2, 3, 7 and 13.
3. Report anything found; further 0.1.x releases are for those fixes. 0.2.0 (VEGAS project import) follows the owner's go-ahead.
