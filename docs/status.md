# Status and continuation

Updated: 2026-12-06, at the end of the Prototype 0.2.1 session ("Core VEGAS FX Compatibility & Media Processing").

## Where things stand

- **Version:** 0.2.1 (`package.json`, About dialog, `.sbx` files record `SandBox 0.2.1`).
- **Base:** GitHub `gitouko/SandBox` at `9f4d158` ("v0.2.0"), continued in place (no restart, same architecture). The work is uncommitted in the agent's workspace and delivered as files into the owner's working folder. **Nothing was pushed, merged, published or released.** The owner's `.veg` projects and media stay in the git-ignored `tests/e2e/media/`.
- **Project format 7.** 0.2.1 opens formats 1–6 unchanged in meaning and saves format 7, which 0.2.0 refuses with its "newer SandBox" message. Opening never rewrites a file; saving over an older-format file asks first.
- **Dependencies:** unchanged; no new or upgraded dependency. **No third-party code copied.** BananaV (revision `b90f413…`) was consulted for facts about VEGAS's files and plug-ins only (listed in [veg-format.md](veg-format.md) and `THIRD_PARTY_NOTICES.md`); every 0.2.1 effect's processing is SandBox's own.

## What 0.2.1 changed

| Area | 0.2.0 | 0.2.1 |
|---|---|---|
| Events inside transitions | Event FX, Pan/Crop and Properties hard to reach on a crossfaded event (the transition took the clicks) | **Head buttons** (PC, fx) on every video event and fx on audio events; one context menu with the transition's items *and* Event FX…, Event Pan/Crop…, Media FX…, Properties… |
| Media identity | Replacing media made a new asset id | **Logical entries** keep their id when their file is replaced or located (name kept in `original`); entries reading one file share decoders and caches but never merge |
| Project Media | One flat list | **Grouped** (by file; expand to the entries) and **Individual** views, remembered; replace one entry, the selection or a whole group; **Media Properties**; **Media FX** |
| Playback rate and reverse | Only from imported projects | **Event Properties › Playback** (typed rate ×, what a change keeps — length or source span —, Reverse, Preserve Pitch, Normal Speed), **context menu** (Reverse, Normal Speed, Preserve Pitch), **label indicators** (×rate, ◂, tape), multi-event, one undo step each |
| Source anchoring | Reset to rate 1 could jump the source | Invariants (tested): rate changes, reverse and Normal Speed never move the source at the event's start; reversing twice restores the event exactly; splits, trims, slips and replacement keep the mapping |
| Time stretch | — | **Time Stretch/Compress**: Ctrl+drag an edge, or the bottom toolbar's stretch tool: rate = source span / new length (1/64–64); audio keeps its pitch unless **Preserve Pitch** is off (tape-like) |
| Audio Event FX | Kept, not processed | **Processed in order** on the event's own sound (before its gain and fades): Distortion, ExpressFX Distortion, **Pitch Shift** (the plug-in: tape-like or Preserve duration, separate from the event's own pitch, which keeps −24…+24 st), Gain, Pan, Parametric EQ; split chains sound as one; Bypass All includes them; Distortion and ExpressFX Distortion also as Track FX |
| Video FX | HSL Adjust, Invert, Vignette | **Color Curves** (R, G, B, A with Bézier handles; graph editor + typed fields), **Convolution Kernel**, **Mirror**, **Spherize**, **Bump Map** — CPU reference + GLSL, presets, typed fields, Live Preview |
| Media FX | — | Effects owned by a media entry, shown by all its events before their Event FX and Pan/Crop, animated in media time (chain window, owner "Media FX") |
| Frame rates | Exact rates only (e.g. 29.97 meant NTSC; 23 or 29 refused) | **Any decimal rate 1–240 fps** (29.97 is exactly 2997/100; fractions too); frame boundaries `round(n × 141120000 × q/p)` everywhere (stepping, snapping, quantizing, rulers, keyframes, rendering, import) |
| Native import | Mapped HSL Adjust and Invert | Also the five video effects and three audio plug-ins; every native effect keeps its record (carried ones marked `mapped`), with **named OFX keyframes** (bounded); Custom track compositing identified (its compositor class kept); animated Pan/Crop flips flip where the size crosses zero |
| Recovery | — | **File › Re-evaluate Native Compatibility** (also in the import report): carries kept records SandBox can now render, at their native place (Pan/Crop side included), no duplicates, never re-adding what the user removed, one undo step; reports what remains |
| Report | Text copy | Also **Export JSON…** (saved locally; folders left out unless asked) |
| Format | 6 | 7 |

UI fixes found by the new checks: the Project Media view buttons overlapped (22 px each; clicking "Grouped" chose "Individual"). The transition's first menu item keeps 0.2.0's name, *Transition Properties…*; the transition types moved into a *Transition Type* submenu because the event's own items now follow in the same menu.

## Verified here (Linux VM, headless Chrome with software WebGL)

- `npm test`: **253 tests pass** (new: `rates`, `retime021`, `eventFx`, `recover`, `v021misc`; updated expectations in `edit`, `projectFile`, `retime` where 0.2.1 changed behaviour on purpose). The random-edit fuzz passes **300 seeds**. `npm run check` and `npm run build` pass.
- **`check_v021.py`: 44/44** through the real interface (parts A–G, see AGENTS.md), including: the transitional event's fx button and menu; rate 2 from Event Properties keeping the length and source anchor; Reverse twice and Normal Speed restoring the event exactly; Ctrl+drag stretch (rate × length = span), undo, save/reopen in format 7; Distortion from the organizer changing the mix; Pitch Shift tape +12 st → 440 Hz from 220 Hz and silence after half the event; Preserve duration → 440 Hz to the end; **the WAV render equals the mix with Audio Event FX** (within 16-bit rounding: 1.5·10⁻⁵); Bypass All; grouped/individual views after Replace Media; Mirror as Media FX on one entry only; 29.97, 23.5, 239.99 and 240 typed (frames step to the rounded boundaries), 241 refused; the five effects from the organizer; the curve editor; all four `.veg` projects; JSON export without folder names; Re-evaluate on a 0.2.0-style copy of THE EPICNESS OF FLIPPY restoring **the same effects in the same chain order and Pan/Crop place on every track and event**, in one undo step.
- **GPU vs CPU reference** (`check_effects.py`): all rows pass, including 14 new ones (the five effects with several settings each, a three-effect chain, Mirror and Spherize before Pan/Crop).
- **Older suites, unchanged results:** 0.2.0 (52/52), 0.1.4 part A against a 0.1.3 build on the owner's `test 0.1.3.sbx` (**all 304 preview frames identical RGB**, renders within encoder noise, **audio identical**), 0.1.4 part B, 0.1.3 and 0.1.2 suites, features, timeline, export, Pan/Crop, integrity, lifecycle, rotation, A/V sync. Two old expectations were updated because 0.2.1 changed them on purpose: `check_v013` 10 (the context menu now has *Preserve Pitch*, a playback switch, not a pitch command) and `check_v012` 11 (Replace Media keeps the entry's id).
- **0.2.0 → 0.2.1 parity:** `check_v015.py` with the 0.2.0 build in place of 0.1.4: a project with 0.1.4's features made and saved by 0.2.0 shows **all 40 preview frames identical** in 0.2.1, saves as format 7 and reopens to itself; part B passes. (Its first check fails as expected: 0.2.0 saves format 6, not 4.)
- **Not run here:** `check_format1.py` (needs a 0.1.1 build; this clone's history starts at 0.1.3), `check_legacy.py` (needs a 0.1.2 build and the owner's replacement media), `check_owner_project.py` (the owner's baseline renders are not in this workspace), `check_v015.py` part A against 0.1.4 (no 0.1.4 build; run against the 0.2.0 build instead, see below).

### The owner's `.veg` projects, compared with the 0.2.0 reports

Findings counted per status (instances), 0.2.0 → 0.2.1:

| Project | Implemented | Inferred | Partial | Preserved | Unsupported |
|---|---|---|---|---|---|
| THE EPICNESS OF FLIPPY | 709 → 2,897 | 87 → 143 | 0 → 270 | 3,074 → 886 | 11 → 11 |
| X Goes Crazy | 282 → 611 | 63 → 67 | 0 → 1 | 372 → 43 | — |
| CoolVEGReplace | 506 → 512 | 0 → 2 | 1 → 5 | 32 → 26 | 1 → 1 |
| scan (VEGAS 8) | 14,195 → 14,195 | 270 → 270 | 1 → 1 | 254 → 254 | 5 → 5 |

Now carried across the four projects: 1,644 Distortion (1,330 in THE EPICNESS OF FLIPPY, 314 in X Goes Crazy), 708 Pitch Shift, 2 ExpressFX Distortion; 62 Color Curves, 49 Convolution Kernel, 34 Mirror, 13 Spherize, 11 Bump Map. "Partial" is mostly Pitch Shift with Preserve duration (SandBox's pitch processor instead of VEGAS's stretch modes) and chains that mix carried and kept plug-ins. Still preserved, largest: `{F4205AB4…}` (686, see the research notes in [veg-format.md](veg-format.md): probably Deform), `{8DBE8301…}` (214, VEGAS 8, unknown), audio plug-ins SandBox lacks (Chorus, Vibrato, Flange, Delay, VEGAS's default track plug-ins). The full 0.2.1 reports were delivered next to the 0.2.0 ones.

## Decisions made without the owner's guidance

1. **Preserve Pitch defaults on** for every audio event (and imported rated audio); off gives tape-like speed and pitch.
2. **Rate limits 1/64–64×** for typed rates and stretches (0.2.0's import limits).
3. **A rate change keeps the length by default** (VEGAS's Playback rate behaviour); the other choice keeps the source span. Reading past the media's end is allowed and noted (the last frame holds; sound is silent there).
4. **Keyframes are not reversed** with the event (they stay in event time); a stretch keeps the event's offset.
5. **Decimal rates are exact** (29.97 = 2997/100, not 30000/1001); the NTSC rates stay in the list.
6. **Audio Event FX run before the event's gain and fades**, the event's channels before the chain.
7. **Pitch Shift without Preserve duration**: the event keeps its length; a raised sound ends early (silence), a lowered one is cut at the event's end. Effects before a Pitch Shift are automated in its input time. Pitch Shift parameters are not animatable; it is event-only.
8. **Distortion and ExpressFX Distortion processing** are SandBox's own readings of the plug-ins' settings (curves in dB per half-wave; drive/bend/hard clip/mix). The ExpressFX default is not the identity.
9. **Color Curves' channel order (R, G, B, A)** inferred from two preset names; handles taken from the stored offsets. Curves are static (not animatable).
10. **Mirror, Spherize, Bump Map geometry**: my reading of VEGAS's parameters (side kept, bulge/pinch profile, light model with intensity × 4). Not measured against VEGAS.
11. **Animated Pan/Crop flips** interpolate the signed size (the picture flips at the zero crossing).
12. **Re-evaluate placement**: native positions when they can be matched; effects the user added at the end are taken to come after the native chain; otherwise appended (reported). Removed carried effects are never re-added.
13. **Every native effect keeps a record** (also carried ones), so projects grow somewhat (records are bounded).
14. **Factory preset values** for Distortion, ExpressFX Distortion, Pitch Shift, Color Curves and Convolution Kernel were taken from the owner's corpus and BananaV's research tables (VEGAS's own values).
15. **Organizer naming**: the old "Pitch Shift" entry (the events' own pitch) is now **Event Pitch**; "Pitch Shift" is the plug-in.

## For the owner

- **Approval asked:** reusing BananaV's *facts* (record layouts, parameter ranges, preset values, mode names) as described in `THIRD_PARTY_NOTICES.md`; no code was copied or translated. If you want stricter separation, the three audio record layouts and the preset tables are the parts to re-derive.
- **Please check by eye/ear in the app:** the five video effects and the two distortions against VEGAS on your projects (none was compared with a VEGAS render); the Grouped/Individual media views; the stretch tool feel; Event Properties' Playback section.
- **Carried forward from 0.2.0's list:** done now — rounded frame rates, Audio Event FX processing, the Time Stretch tool. **Still not done:** track context menus as in VEGAS, Window Layouts, the expanded Video Preview toolbar, an independent output frame rate in Render As, MP3 render (needs approval of `@mediabunny/mp3-encoder`), event/track envelopes, region import.

## Not verified / open

- Nothing in 0.2.1 has been compared with VEGAS output (effects, audio plug-ins, Color Curves shapes, Pan/Crop flip timing, Custom compositing).
- Not carried yet: OFX keyframes of Color Curves, Convolution weights and Spherize size (first values used; reported); VEGAS's Time Stretch modes; `{F4205AB4…}`, `{8DBE8301…}` and the Custom compositor `{C8C5F00A…}` (identities unknown).
- Performance: a 4 s segment of Audio Event FX costs about 10 ms per Distortion/EQ and 13 ms per ExpressFX Distortion on this VM (computed when playback first reaches it, or ahead through `prepare`); dense projects (THE EPICNESS OF FLIPPY: 1,330 distorted events) were imported in the checks but neither played back in real time nor rendered here.

---

# Record of 0.2.0 (kept for reference)

Written at the end of the Prototype 0.2.0 session; superseded where 0.2.1 above says so.

### Where things stood at 0.2.0

- **Version:** 0.2.0 (`package.json`, About dialog, `.sbx` files record `SandBox 0.2.0`).
- **Base:** GitHub `gitouko/SandBox` at `b46263d` ("v0.1.5"). 0.2.0 is uncommitted work on a local branch `v0.2.0-work` in the agent's workspace, delivered as files into the owner's working folder. **Nothing was pushed, merged, published or released.** The owner's `.veg` projects and media stay in the git-ignored `tests/e2e/media/` (`veg/` for the projects).
- **Project format 6.** 0.2.0 opens formats 1–5 unchanged in meaning (events play at rate 1) and saves format 6, which 0.1.5 refuses with its "newer SandBox" message. Opening never rewrites a file; saving over an older-format file asks first.
- **Dependencies:** unchanged (`mediabunny` 1.66.5 — its built-in WAV and FLAC writers are used, no extension; `typescript` 7.0.2, `vite` 8.4.1, `@types/node` 24.19.4; vendored Signalsmith Stretch and Linear). No new or upgraded dependency. **No third-party code copied**: BananaV (revision `b90f413…`) was consulted for format facts only, each marked in [veg-format.md](veg-format.md).
- **Mission and release strategy:** [roadmap.md](roadmap.md).

### What 0.2.0 changed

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

### Verification evidence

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

### Not verified

- Anything on the owner's hardware (RTX 4070, Windows 11, Chrome and Edge): GPU parity, real-GPU playback and render speed, real file pickers.
- **Against VEGAS itself:** no imported project was compared with a VEGAS render. In particular: the shapes of the native fade and keyframe curves, the legacy Invert, the rated-audio stretch (pitch kept, inferred from the method field), the audio pan law, Text sizes, Pan/Crop smoothness. The event channel values other than Both (from research; no corpus project uses them).
- Projects from VEGAS 13 and later (none in the corpus).
- FLAC rendering (this headless Chrome has no FLAC encoder; the option says so). Listening to WAV renders.
- Frame rates such as 23 or 29 fps (refused).

### Decisions made without explicit owner guidance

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

### Known limitations

- Import: only HSL Adjust and Invert are rendered; other native effects, Audio Event/Track FX chains, envelopes, masks, Track Motion and regions are preserved and reported. VEGAS 8 to Pro 12 only.
- Rates whose frames are not a whole number of ticks (rounded frame boundaries) are not implemented yet.
- Not done from the 0.2.0 scope: ordered Audio Event FX processing, the Time Stretch/Compress tool, VEGAS-style track context menus, Window Layouts, the expanded Video Preview toolbar, an output frame rate independent of the project's, MP3 (needs approval of `@mediabunny/mp3-encoder`). See [roadmap.md](roadmap.md).

### Next actions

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
