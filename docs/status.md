# Status and continuation

Updated: 2026-12-07, at the end of the Prototype 0.2.2 session ("Advanced Track Processing & Legacy Compatibility").

## Where things stand

- **Version:** 0.2.2 (`package.json`, About dialog, `.sbx` files record `SandBox 0.2.2`).
- **Base:** 0.2.1 (`9c7d176`), continued in place (same architecture). The work is committed in the agent's clone as stage commits after `9c7d176` and delivered as files into the owner's working folder. **Nothing was pushed, merged, published or released.** The owner's `.veg` projects and media stay in the git-ignored `tests/e2e/media/`.
- **Project format 8.** 0.2.2 opens formats 1–7 unchanged in meaning and saves format 8, which 0.2.1 refuses with its "newer SandBox" message. Opening never rewrites a file; saving over an older-format file asks first. Native `.veg` files are only read.
- **Dependencies:** unchanged; no new or upgraded dependency. **No third-party code copied.** BananaV (revision `b90f413…`) was consulted for facts about VEGAS's files only (listed in [veg-format.md](veg-format.md) and `THIRD_PARTY_NOTICES.md`); every 0.2.2 effect, motion and envelope computation is SandBox's own.

## What 0.2.2 changed

| Area | 0.2.1 | 0.2.2 |
|---|---|---|
| Grouped Project Media | Grouped view without the entries' commands (switch to Individual for them) | The file row has them: Add at Cursor, Replace All / Selected / One Entry, Locate File, Media FX per entry (and copy between entries), Media Properties, Loop, Remove Unused Entries; each acts on explicit entries, never a merged identity |
| Waveforms | Drawn from the event's offset at rate 1 (wrong for rated, reversed, looped audio) | Read from the **source clock** (every pixel's interval through `sourceTime`) from a min/max peak pyramid |
| Source end | — | A notch on an event's right edge when it cannot extend (the file's end, or its start when reversed) |
| Track Motion | — | **2D Track Motion** window: typed box, orientation, rotation about a movable centre, workspace handles, keyframes with curves, Live Preview; **Parent Motion** on compositing parents; **2D Shadow** and **2D Glow** lanes with their own keys; presets; native Track Motion records read |
| Re-evaluate | Applied at once | A **previewed proposal**: the project shows the result, Cancel restores it exactly, Apply is one undo step |
| Presets | Factory only | **User presets** for Video FX, Audio FX and Track Motion: save, overwrite (asks), rename, delete, drag from the organizer by id, backup export/import; stored in the browser, never in projects |
| Color Curves | One graph of four curves | **Compact editor** (channel choice, other curves faint, typed point fields; RGB edits all three when they match) and the **Infrared** factory preset |
| Event lines | — | **Opacity** (video) and **gain** (audio) lines in the event body: drag (Ctrl fine), double-click resets, the selection follows, one undo step |
| Tracks | Rename, mute/solo, compositing | **Context menus** as in VEGAS (envelopes, switches, pan type, Duplicate Track, groups, colors, Default Track Properties…), F2 rename, a **pan control**, **Invert Phase**, **organizational track groups** (collapse; no effect on output), **display colors** |
| Automation | — | Track **volume, pan, composite level and mute envelopes** (VEGAS units; per-sample in the mixer; hold/linear/fast/slow/smooth/sharp curves); points added by double-click, dragged, typed (Live Preview), removed; native envelopes mapped |
| Video FX | 0.2.1's set | **Gaussian Blur, Linear Blur, Deform** (CPU reference + GLSL, presets, typed fields) |
| Audio Track FX | Distortions, EQ, Pan, Gain | **Track Noise Gate, Track EQ, Track Compressor** (stateful, block-independent); VEGAS's three default track plug-ins carried from `.veg` |
| Animation | Convolution Kernel weights and Spherize size: first value only | Their parts animate separately (native keys carried) |
| Native data | Masks reported unsupported | **Masks kept** (keys, paths, anchors, feathering, modes; bounded) and reported; track envelopes, switches (Mute bit), Invert Phase, pan, Track Motion and the three track plug-ins read |
| Reports | One report, rewritten by Re-evaluate | **Original Import** (kept as imported, with the source's size and hash) and **Current Compatibility** (computed from the project now); render disclosure and JSON export (schema 2) use the current one; `File › Native Compatibility Report…` shows both, also after reopening |
| Format | 7 | 8 |

Defects found and fixed during verification (each has a check): the Track Motion lane checkbox toggled twice (a click on its label bubbled to the lane); **a 3 s region of scan.veg could not be rendered** ("Some audio could not be decoded or processed": a track with Track EQ/Compressor/Gate mixes in segments with pre-roll that read past the block, but its pitched events were prepared only for the block; now the prepared range covers the segments, in export and playback); **the paused preview stayed undrawn after a seek when three or more events read one file at different times** (the per-file request slot let one picture's requests supersede each other; reproduced in the 0.2.1 build too, so it predates 0.2.2; now a picture's requests form one batch and only a newer picture supersedes them, and the per-file frame cache grows to the number of times one picture reads, at most 24).

## Verified here (Linux VM, headless Chrome with software WebGL)

Every result below was produced in this session on the final code (2026-12-07), not carried over.

- `npm run check` and `npm run build` pass. **`npm test`: 302 tests pass** (new: `motion`, `newfx`, `tracks022`, `presets`, `current`, `waveform`; extended: `veg`, `projectFile`, `recover`, `retime`). **The random-edit fuzz passes 300 seeds** (`FUZZ_SEEDS=300`).
- **`check_v022.py`: 84/84** through the real interface: **T** track menus (envelopes, pan type, switches, Duplicate Track, groups, colors, Default Track Properties), F2 rename, the pan field, envelope points added by double-click, dragged and typed with the mix following per sample, event opacity and gain lines, a video mute envelope, save and reopen; **M** Track Motion (typed box, rotation, 2D Shadow and Glow, keyframes on Position and Shadow, Parent Motion, Duplicate Track) with MP4 renders read back by ffmpeg; **P** user presets (save, overwrite with confirmation, protected factory names, rename, drag by id, reload, export, delete, import; Track Motion presets); **C** compact Color Curves and Infrared; **G** Grouped Project Media commands on three entries bound to one file; **R** Re-evaluate on THE EPICNESS OF FLIPPY (preview, Cancel restores, Apply is one undo step), the Original and Current reports across save and reopen, and no stale report after New Project; **N** the four `.veg` projects' 0.2.2 mappings; **S** a paused picture with three events reading one file at different times drawn at every seek.
- **GPU vs CPU references** (`check_effects.py`): all rows pass, including the 0.2.2 rows (Gaussian and Linear Blur, Deform, Track Motion boxes, Shadow and Glow).
- **Older suites, current build:** `check_v021` 45/45, `check_v020` 52/52, `check_export` (12, every failure path), `check_integrity` (19), `check_features` and `check_timeline` (all checks true, including "scrub: the latest position wins"), `check_rotation`, `check_sync_scale` (A/V offset 0.0 ms). **With the owner's own projects** (`test 0.1.2.sbx`, `test 0.1.3.sbx`, staged from the owner's folder into the git-ignored media folder): `check_pancrop` 47 passed, `check_lifecycle` 16 passed (12 reopen-and-relink cycles: no JS heap growth), `check_v012` 68 passed, `check_v013` 46 passed, `check_v014` part B 56 passed; no failures.
- **0.2.1 → 0.2.2 parity** (`check_v015.py` with the 0.2.1 build): a project made and saved by 0.2.1 shows **all 40 preview frames identical** in 0.2.2, saves as format 8 and reopens to itself; part B passes. (Its first check fails as expected: it expects the 0.1.4-era format.)
- **Renders read back independently** with ffmpeg in `check_v022` part M (Track Motion region and whole project) and `check_v013` (29.97 fps region: 30 frames).

### The owner's `.veg` projects, compared with the 0.2.1 reports

Findings counted per status (instances), 0.2.1 → 0.2.2 (same report semantics; the full 0.2.2 reports are delivered next to the 0.2.1 ones):

| Project | Tracks, events | Implemented | Inferred | Partial | Preserved | Unsupported |
|---|---|---|---|---|---|---|
| THE EPICNESS OF FLIPPY (VEGAS 11.1) | 7, 1,455 | 2,897 → 2,908 | 143 → 143 | 270 → 270 | 886 → 882 | 11 → 4 |
| X Goes Crazy (11.1) | 2, 628 | 611 → 618 | 67 → 67 | 1 → 1 | 43 → 36 | — |
| CoolVEGReplace (12) | 7, 774 | 512 → 524 | 2 → 2 | 5 → 5 | 26 → 14 | 1 → 1 |
| scan (VEGAS 8) | 24, 7,943 | 14,195 → 14,225 | 270 → 500 | 1 → 1 | 254 → 10 | 5 → 0 |

- **Newly carried:** Gaussian Blur (5, Flippy), Linear Blur (3, X Goes Crazy; 214 legacy records in scan, inferred), VEGAS's default track plug-ins as Track Noise Gate / EQ / Compressor (6 Flippy, 3 X Goes Crazy, 12 CoolVEGReplace, 30 scan; 10 of scan's Track EQ records have an older layout, read as inferred), scan's Track Motion (1, with its 2D Shadow) and four track pan envelopes (inferred: all at the centre), track pans (3, as Balance 0 dB).
- **Masks:** Flippy's 7 masked events moved from Unsupported to Preserved (kept with the event, not applied: they show unmasked).
- **Still kept, not rendered (largest):** Flippy's 685 legacy Deform records (named, value order unknown), unidentified legacy plug-ins (Newspaper 21, `{11C9191D…}` 19, Afterlife 15, …), Swirl, Light Rays, Soft Contrast, Gradient Map (legacy, named only); X Goes Crazy's Radial Pixelate, Cookie Cutter, TV Simulator, Pinch/Punch, Pixelate, Glow, Film Effects; CoolVEGReplace's Starburst, Swirl and four unidentified plug-ins, ExpressFX Chorus, Vibrato; scan's Reverb and Smooth/Enhance (track plug-ins). Unsupported: Flippy's 4 Custom-compositor tracks (Source Alpha used), CoolVEGReplace's Sony Test Pattern generator.
- **Partial:** Pitch Shift's Preserve duration (SandBox's pitch processor, 264 + 3), mixed Audio FX chains, scan's text generator.

### Research outcomes

- **Flippy's custom compositor `{C8C5F00A-EA00-429D-8611-9B07E90692D1}`: not identified.** The four track blocks are 0xB4 bytes each (mode −1, level 1, the class at 0x6C, nothing else non-zero); no other chunk names the class or holds compositor settings; BananaV reads only modes 1, 2, 3, 12 and treats the rest as Source Alpha; a web search found nothing. Kept, Source Alpha used, disclosed in reports and before rendering. Needs a controlled VEGAS sample (see "For the owner").
- **Legacy Deform `{F4205AB4…}`: identity confirmed by name only** (a public VEGAS plug-in list), not mapped: ten values in −1…1 match the OFX Deform's parameter count, but their order cannot be established from the corpus.
- **Legacy Linear Blur `{8DBE8301…}`** (scan, 214): mapped as an **inferred** identity (two numbers shaped like Angle and Amount; no source names the class).
- **scan's Track Motion:** the identity box with an invisible 2D Shadow (intensity 0); carried, changes nothing.
- **scan's track pan envelopes:** four, every point at the centre; carried (the sign convention is not exercised by the corpus).
- **Track switches:** header bit 0 = Mute (BananaV's tests; **inferred**: no corpus track has it); bits 0x10 and 0x100000 seen, meaning unknown, kept and reported; Solo not found; Invert Phase read from the audio settings (all zero in the corpus); the track pan type is not stored where SandBox reads (Balance 0 dB used, reported).
- **Masks:** layout read (research from BananaV, confirmed on Flippy's 7 masks: one keyframe, one closed antialiased positive path of 17 anchors, feather 0.02 both ways).

### Dense projects

Measured with `measure_v022.py` on this VM (headless Chrome, **software WebGL** through SwiftShader, no GPU; numbers are not RTX 4070 figures). The owner's media are not in this workspace, so every media entry was relinked to `fredcrazy.mp4` (one 31 s file read by every event: a worst case for shared decoding). "Densest" is the second with the most events.

| Project | Import ms | Densest | Timeline draw ms, whole / 10 s view (median / p90) | Seek to drawn frame ms (median / p90, 30 seeks) | 10 s mix at the densest point ms (× real time) | 6 s playback from Space | 3 s MP4 region render | Edit of every event, ms (edit / undo) | JS heap MB: before → loaded → closed |
|---|---|---|---|---|---|---|---|---|---|
| CoolVEGReplace | 70 | 5 events at 15 s | 0.8 / 1.4; 1.6 / 3.4 | 50 / 86 | 152 (66×) | clock 5.92 s in 6.07 s; 4 frames dropped; no silent block | 1.9 s (37 fps) | 774 events: 5.5 / 0.3 | 3.2 → 6.1 → 7.4 |
| THE EPICNESS OF FLIPPY | 286 | 4 at 24 s | 0.6 / 1.1; 2.0 / 25 | 53 / 114 | 391 (26×) | 5.85 s in 6.01 s; 150 of ~180 frames dropped; no silent block | 35.4 s (2.5 fps) | 1,455: 12.5 / 0.0 | 7.4 → 12.9 → 12.5 |
| X Goes Crazy | 78 | 2 at 0 s | 3.4 / 29; 2.5 / 24 | 48 / 94 | 57 (176×) | 5.88 s in 6.05 s; 141 dropped; no silent block | 41.9 s (2.2 fps) | 628: 10.5 / 0.1 | 12.5 → 14.3 → 14.0 |
| scan (VEGAS 8) | 428 | 16 at 14 s | 3.8 / 26; 0.9 / 2.2 | 138 / 384 | 578 (17×) | 5.86 s in 6.08 s; 164 dropped; no silent block | 80.7 s (1.1 fps) | 7,943: 17.6 / 0.0 | 14.0 → 19.7 → 18.2 |

- **Audio keeps up everywhere:** every mix runs well faster than real time (17× at scan's densest point; its rendered 3 s region holds 806 events, 103 of them pitched and 28 rated), and no playback poll found a silent block.
- **Video does not keep up here:** in software WebGL the dense projects show 2–5 of every 30 frames during playback and render at 1–2.5 fps. This VM cannot say what the RTX 4070 does; the owner-side procedure below measures it.
- **scan's region render failed before this session's fix** (see the defects above); it now completes. Whole-project renders of the four dense projects were not run here (Flippy's 3 s took 35 s; scan's 41 s project would take about 18 minutes).
- **Undo:** one edit moving all 7,943 of scan's events is one step, 17.6 ms; undo and redo are pointer swaps (under 0.5 ms).
- **Memory (JS heap only, after a forced garbage collection; decoded frames, GPU textures and audio buffers are outside it):** closing a project with New Project releases what it added (three Flippy open/play/close cycles: 3.1 MB fresh, 5.8–6.5 MB after each close, no growth trend; one reading of 10.4 MB while the closed project's background work finished). The table's "closed" column includes the previous projects' leftovers because the four were measured in sequence.
- **Compositing cost** (one 1920×1080 clip, preview canvas 768×432, redraws of a cached frame with a read-back, mean of 40): plain 6.5 ms; identity Track Motion 7.0 ms (fast path: same picture); a moved and rotated box 10.3 ms; + 2D Shadow 59 ms; + 2D Glow 119 ms (each halo is two Gaussian passes and a tint; software GL). **Audio:** a 10 s mix of one track 60 ms; with 200-point volume and pan envelopes and a mute envelope 84 ms (both over 100× real time).

**Owner-side check on the Dell G16 (Chrome or Edge):** `npm run build`; put the four `.veg` files in `tests/e2e/media/veg/` and `fredcrazy.mp4` in `tests/e2e/media/`; install Python and Playwright (`pip install playwright`); run `set CHROME=C:\Program Files\Google\Chrome\Application\chrome.exe` then `python tests/e2e/measure_v022.py` (it writes `tests/e2e/out/measure_v022.json`). The harness launches Chrome with software WebGL (`--use-angle=swiftshader`); for GPU figures remove those two flags in `harness.py`'s `launch` for that run. By hand: import THE EPICNESS OF FLIPPY with its media found, play from 0:20 for ten seconds with the preview at Auto and note whether audio stays continuous and the picture keeps up; render 0:20–0:23 as MP4 and time it.

## Decisions made without the owner's guidance

1. **Static track controls are trims of their envelopes:** volume multiplies (dB add), pan adds and clamps, composite level multiplies (my reading of the VEGAS manual).
2. **Track mute bit applied** although no corpus track has it (BananaV's VEGAS samples); unknown header bits are reported, never applied.
3. **Imported pan uses Balance 0 dB** (the native pan type is not found); new tracks take the pan type from Default Track Properties.
4. **Track Motion units** (frame fractions, y up, counter-clockwise, signed sizes for flips) are SandBox's conversion of the native layout; 3D parts are kept, not applied; **Shadow/Glow blur** is SandBox's model (σ from the blur percentage and the frame width).
5. **The Custom compositor stays Source Alpha** (no guessed compositor); the render dialog discloses it.
6. **Masks are kept, not applied** (0.2.3 scope); masked events show unmasked and are disclosed.
7. **Legacy Linear Blur mapped as inferred; legacy Deform not mapped** (value order unknown); SandBox's Deform follows the OFX parameters.
8. **Track Gate/EQ/Compressor processing** is SandBox's own from the parameters' meaning (gate detector with a 20 ms peak hold; compressor with soft knee from the parameters; EQ biquads); a neutral chain costs nothing. scan's older Track EQ records are read with the later layout (inferred).
9. **User presets live in the browser** (IndexedDB), never in projects; backups are explicit JSON files. Applying a preset sets values at the keyframe cursor (animation is never removed). Factory names are protected.
10. **Event line drags:** the selection follows (opacity by the same amount, gain by the same factor).
11. **Track groups are organizational only** (no output effect); Default Track Properties apply to new tracks only.
12. **The Original Import report is bounded** (1,000 findings, 16 places each) and fingerprinted (FNV-1a, size); the Current report is recomputed, never stored.
13. **Segment-mixed tracks prepare their pitched runs over the segment reach** (slightly more work ahead of playback and render; correctness over cost).
14. **The exact-frame cache per file grows with one picture's needs** (up to 24 frames), trading memory for not re-decoding every layer on each redraw.

## For the owner

- **Approval asked:** reusing BananaV's *facts* for 0.2.2 (track plug-in record layouts, mask layout, envelope kinds, Track Motion layout, the track mute bit, the blur range-to-sigma relation), as listed in `THIRD_PARTY_NOTICES.md`; no code copied or translated.
- **Controlled VEGAS samples that would settle open questions:** a track with the Custom compositor `{C8C5F00A…}` in a fresh project (and the compositor's name in VEGAS's dialog); legacy Deform with one parameter changed at a time; a muted track and a soloed track; a track per pan type; a pan envelope at full left; a masked event with two paths and an animated mask; renders of each for comparison.
- **Please check in the app (none was compared with VEGAS):** Track Motion, Shadow and Glow on your projects; the three blurs and Deform; the track plug-ins' sound; envelopes' feel; the compact Color Curves editor; the Grouped media commands.
- **Owner-side performance check (your Dell G16 / RTX 4070):** see "Dense projects" above.

## Not verified / open

- Nothing in 0.2.2 was compared with VEGAS output (imported Track Motion's units and directions, Shadow/Glow, blur radii, Deform's geometry, the track plug-ins' sound, envelope curve shapes, the inferred legacy Linear Blur).
- Masks are not applied; 3D Track Motion is not applied; event envelopes, region import, the native pan type and the Custom compositor remain open (see [roadmap.md](roadmap.md)).
- **Not run here:** `check_v014.py` part A, `check_legacy.py` and `check_format1.py` (they compare with 0.1.1–0.1.3 builds, which would have to be rebuilt from history; the step that matters for this release, 0.2.1 → 0.2.2, was checked with `check_v015.py` against the 0.2.1 build instead), `check_owner_project.py` (its baseline renders have other names in the owner's folder).
- **Performance on real hardware is unmeasured:** every figure above is software WebGL; dense projects did not play in real time here (picture), audio did. Shadow and Glow cost tens of milliseconds per preview frame in software GL; whether that matters on the RTX 4070 is for the owner-side check.

---

# Record of 0.2.1 (kept for reference)

Written at the end of the Prototype 0.2.1 session; superseded where 0.2.2 above says so.

### Where things stood at 0.2.1

- **Version:** 0.2.1 (`package.json`, About dialog, `.sbx` files record `SandBox 0.2.1`).
- **Base:** GitHub `gitouko/SandBox` at `9f4d158` ("v0.2.0"), continued in place (no restart, same architecture). The work is uncommitted in the agent's workspace and delivered as files into the owner's working folder. **Nothing was pushed, merged, published or released.** The owner's `.veg` projects and media stay in the git-ignored `tests/e2e/media/`.
- **Project format 7.** 0.2.1 opens formats 1–6 unchanged in meaning and saves format 7, which 0.2.0 refuses with its "newer SandBox" message. Opening never rewrites a file; saving over an older-format file asks first.
- **Dependencies:** unchanged; no new or upgraded dependency. **No third-party code copied.** BananaV (revision `b90f413…`) was consulted for facts about VEGAS's files and plug-ins only (listed in [veg-format.md](veg-format.md) and `THIRD_PARTY_NOTICES.md`); every 0.2.1 effect's processing is SandBox's own.

### What 0.2.1 changed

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

### Verified here (Linux VM, headless Chrome with software WebGL)

- `npm test`: **253 tests pass** (new: `rates`, `retime021`, `eventFx`, `recover`, `v021misc`; updated expectations in `edit`, `projectFile`, `retime` where 0.2.1 changed behaviour on purpose). The random-edit fuzz passes **300 seeds**. `npm run check` and `npm run build` pass.
- **`check_v021.py`: 44/44** through the real interface (parts A–G, see AGENTS.md), including: the transitional event's fx button and menu; rate 2 from Event Properties keeping the length and source anchor; Reverse twice and Normal Speed restoring the event exactly; Ctrl+drag stretch (rate × length = span), undo, save/reopen in format 7; Distortion from the organizer changing the mix; Pitch Shift tape +12 st → 440 Hz from 220 Hz and silence after half the event; Preserve duration → 440 Hz to the end; **the WAV render equals the mix with Audio Event FX** (within 16-bit rounding: 1.5·10⁻⁵); Bypass All; grouped/individual views after Replace Media; Mirror as Media FX on one entry only; 29.97, 23.5, 239.99 and 240 typed (frames step to the rounded boundaries), 241 refused; the five effects from the organizer; the curve editor; all four `.veg` projects; JSON export without folder names; Re-evaluate on a 0.2.0-style copy of THE EPICNESS OF FLIPPY restoring **the same effects in the same chain order and Pan/Crop place on every track and event**, in one undo step.
- **GPU vs CPU reference** (`check_effects.py`): all rows pass, including 14 new ones (the five effects with several settings each, a three-effect chain, Mirror and Spherize before Pan/Crop).
- **Older suites, unchanged results:** 0.2.0 (52/52), 0.1.4 part A against a 0.1.3 build on the owner's `test 0.1.3.sbx` (**all 304 preview frames identical RGB**, renders within encoder noise, **audio identical**), 0.1.4 part B, 0.1.3 and 0.1.2 suites, features, timeline, export, Pan/Crop, integrity, lifecycle, rotation, A/V sync. Two old expectations were updated because 0.2.1 changed them on purpose: `check_v013` 10 (the context menu now has *Preserve Pitch*, a playback switch, not a pitch command) and `check_v012` 11 (Replace Media keeps the entry's id).
- **0.2.0 → 0.2.1 parity:** `check_v015.py` with the 0.2.0 build in place of 0.1.4: a project with 0.1.4's features made and saved by 0.2.0 shows **all 40 preview frames identical** in 0.2.1, saves as format 7 and reopens to itself; part B passes. (Its first check fails as expected: 0.2.0 saves format 6, not 4.)
- **Not run here:** `check_format1.py` (needs a 0.1.1 build; this clone's history starts at 0.1.3), `check_legacy.py` (needs a 0.1.2 build and the owner's replacement media), `check_owner_project.py` (the owner's baseline renders are not in this workspace), `check_v015.py` part A against 0.1.4 (no 0.1.4 build; run against the 0.2.0 build instead, see below).

#### The owner's `.veg` projects, compared with the 0.2.0 reports

Findings counted per status (instances), 0.2.0 → 0.2.1:

| Project | Implemented | Inferred | Partial | Preserved | Unsupported |
|---|---|---|---|---|---|
| THE EPICNESS OF FLIPPY | 709 → 2,897 | 87 → 143 | 0 → 270 | 3,074 → 886 | 11 → 11 |
| X Goes Crazy | 282 → 611 | 63 → 67 | 0 → 1 | 372 → 43 | — |
| CoolVEGReplace | 506 → 512 | 0 → 2 | 1 → 5 | 32 → 26 | 1 → 1 |
| scan (VEGAS 8) | 14,195 → 14,195 | 270 → 270 | 1 → 1 | 254 → 254 | 5 → 5 |

Now carried across the four projects: 1,644 Distortion (1,330 in THE EPICNESS OF FLIPPY, 314 in X Goes Crazy), 708 Pitch Shift, 2 ExpressFX Distortion; 62 Color Curves, 49 Convolution Kernel, 34 Mirror, 13 Spherize, 11 Bump Map. "Partial" is mostly Pitch Shift with Preserve duration (SandBox's pitch processor instead of VEGAS's stretch modes) and chains that mix carried and kept plug-ins. Still preserved, largest: `{F4205AB4…}` (686, see the research notes in [veg-format.md](veg-format.md): probably Deform), `{8DBE8301…}` (214, VEGAS 8, unknown), audio plug-ins SandBox lacks (Chorus, Vibrato, Flange, Delay, VEGAS's default track plug-ins). The full 0.2.1 reports were delivered next to the 0.2.0 ones.

### Decisions made without the owner's guidance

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

### For the owner

- **Approval asked:** reusing BananaV's *facts* (record layouts, parameter ranges, preset values, mode names) as described in `THIRD_PARTY_NOTICES.md`; no code was copied or translated. If you want stricter separation, the three audio record layouts and the preset tables are the parts to re-derive.
- **Please check by eye/ear in the app:** the five video effects and the two distortions against VEGAS on your projects (none was compared with a VEGAS render); the Grouped/Individual media views; the stretch tool feel; Event Properties' Playback section.
- **Carried forward from 0.2.0's list:** done now — rounded frame rates, Audio Event FX processing, the Time Stretch tool. **Still not done:** track context menus as in VEGAS, Window Layouts, the expanded Video Preview toolbar, an independent output frame rate in Render As, MP3 render (needs approval of `@mediabunny/mp3-encoder`), event/track envelopes, region import.

### Not verified / open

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
