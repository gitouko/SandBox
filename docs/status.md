# Status and continuation

Updated: 2026-12-23, at the end of the 0.3.4 session (editing expansion, audio compatibility, themes, stability). The
0.3.3 status and earlier ones follow below it, unchanged.

## Where things stand (0.3.4)

- **Version:** 0.3.4. **A local candidate on branch `0.3.4`: not accepted by the owner, not pushed, not
  published.** Production stays as it is until the owner approves the exact commit through Release Control.
- **Base:** `22e9de4` (0.3.3). Project format 16. No dependency added, none changed.
- **Not confirmed on the devices they were reported from:** the Android start (issues #4, #5) and playback on
  an iPhone 16e (issue #7). The faults were rebuilt here and are gone here; only a phone can say more.

## What 0.3.4 changes

- **Android start:** programs built when needed and split; refusals named, survived and reported (`render/programs.ts`).
- **Playback on phones:** passed decoders closed, bounded frame queues, sound started inside the tap (`device.ts`).
- **Locate** takes a different file after saying what is different (issue #6; `ui/dialogs.ts` `replaceWith`).
- **VEGAS 5 Audio Track FX** read, and offered to earlier imports by Re-evaluate (`veg/read.ts`, `veg/revise.ts`).
- **Subclips** in Project Media, from events, files and `.veg` files (`core/subclips.ts`). An event made from one
  is held to its range: found by the owner in the first candidate, where imported subclips could be dragged on into
  the rest of their file. Re-evaluate gives earlier imports their subclips and ranges.
- **Pitch Shift on audio tracks** (`audio/tape.ts`); **five stretch methods**, formants, ±3 octaves (`core/stretch.ts`).
- **Event switches and commands:** Mute, Lock, Loop, Invert Phase, Normalize, Reduce Interlace Flicker, Undersample,
  Force resample; Heal Split, Close Gaps, Paste Event Attributes, streams and sync (`core/switches.ts`, `core/locks.ts`).
- **Keyframes for every setting** of every Video FX, Audio FX, generator and compositor but the eight that change
  nothing (each says why). Three settings that had never worked do now: Color Grading's HSL curves, Chorus's tempo
  switch, Studio Limiter's Adaptive release. Older projects are read with them at rest.
- **Themes:** Dark (unchanged, the default), Light, any background color, the device's own.
- **Fingers in the detailed editors:** pinch and pan, picking several keyframes and mask points, buttons for what
  Shift, Ctrl and Alt do, snapping turned round while dragging, longer steps, signs, a preview over the whole page.

## Verified here (0.3.4)

Linux VM, two cores, software graphics, Node 22.24.0, Chrome for Testing 159; WebKit and Firefox as Playwright builds
them. No phone, tablet or graphics card.

- **`npm test`:** 637 tests, 636 pass, 0 fail, 1 skipped (it needs projects 0.2.5 saved, which are not here).
- **`check_v034.py` 117/117** (13 of them on subclips from a `.veg`). `check_animation.py` 730/730. Audio settings: 483/483 keyframes heard.
- **Earlier checks, all pass:** v012 68, v013 46, v014 65 and B again 56, v015 B 11, v020 72, v021 49, v022 88, v023 44,
  v025 71, v026 53, v027 58, v028 105, v030 94, v031 63, v032 249 (Chrome, WebKit, Firefox), v033 149, format1 14,
  integrity 19, lifecycle 16, export 12, pancrop 47, owner_project 15, effects, features, timeline, rotation,
  sync_scale, monkey (three seeds).
- **One failure, as in 0.3.3:** v024 H, "playback presents pictures": 78 of 79. This machine draws fewer than the
  four pictures asked for in 2.5 s; none failed to draw.
- **0.3.3 against 0.3.4:** 912 paused frames of the owner's old projects at full size identical, their rendered
  sound identical (`check_legacy.py` with 0.3.3's build); 683 effect pictures identical; three VEGAS projects mixed
  to identical samples; audio effects identical but for Studio Limiter with Adaptive on, on purpose.
- **0.1.2 against 0.3.4:** 608 frames and the sound identical. With the media replaced the framing differs, by the
  rule of 0.2.7 (a picture shown whole shows the new one whole).
- **After the subclip correction** (second candidate): `npm test`, v034, v012, v020, v021, v022, v027, v028, v030,
  timeline, export and monkey run again, all pass; three VEGAS projects still mix to 0.3.3's samples. The others
  above were run on the first candidate.
- **WebKit on Linux can freeze as sound starts.** The page's own stack ends in GStreamer; it happens on a bare page
  and with 0.3.3 too. Apple's devices have no GStreamer. `check_v034.py` P starts it again and says so.

## Asked for and not done (0.3.4)

Each needs a decision or something that is not here; none is hidden in the interface as if it worked.

| Item | Why | What it would take |
|---|---|---|
| Nested timelines | A timeline as media of another: decoding, sound, caches, missing media and exports all assume one timeline | Owner's specification; a version of its own |
| Motion tracking, stereoscopic pairing | New engines, not properties | Owner's decision |
| Persistent sync links between events | Synchronize fixes a pair once; a link that is watched needs rules for every edit | Owner's rules |
| Choosing among several audio streams of a file | The library keeps one stream per file | Work in `media/library.ts` and the format |
| Media overrides (pixel aspect, field order, alpha, source timecode) | No interlaced or non-square processing exists to act on them | Owner's decision |
| Normalize for projects already imported | Re-evaluate offers the VEGAS 5 effects and subclips, not this | A correction in `veg/revise.ts` |
| Event Mute, Lock and Loop from a `.veg` | Which flag bits they are is not known | One project per switch, saved by VEGAS |
| What a native stretch method number means | No file or table connects them | Projects with each method, with a render |
| Phone layout | Deferred by the owner | A version of its own |

## For the owner: what is needed to conclude 0.3.4

1. An Android phone that failed before, and the iPhone 16e or another iPhone (checklists in the handoff).
2. The M1 iPad: the detailed editors with fingers, a theme, a render.
3. Listening: stretch methods on real material, Pitch Shift on a track, an animated one.
4. The help chapters' new text (drafted for the owner to edit), then Release Control verify, preview, go-live.

## Decisions taken without the owner's guidance (reversible)

1. A muted event is drawn darker with slanted lines; a locked one gets a padlock.
2. Light's background is `#dcdfe4`; the logo stands on its dark ground there, since it must not be redrawn.
3. The surface round a picture is gray in every theme.
4. Buttons for held keys show with touch-sized controls, and on any device once a finger was used.
5. Custom starts from the dark theme's own background, so choosing it changes nothing by itself.
6. Old projects keep the three settings that did nothing at rest; HSL curves drawn in one are not kept.
7. Pitch is limited to three octaves each way (accuracy falls off beyond, measured).
8. Past the end of its subclip, with Loop off, an event holds the subclip's last frame and is silent, as VEGAS does.
9. An imported event up to one frame longer than its subclip only holds the last frame; longer, it gets Loop.

## Where things stand (0.3.3)

- **Version:** 0.3.3. **A local candidate on branch `0.3.3`: not accepted by the owner, not pushed, not
  published.** Production stays 0.3.2 until the owner approves the exact commit through Release Control.
- **Base:** `main` = `release` at `f4efd7c` (0.3.2 and the Search Console verification tag, kept).
- **Scope:** selecting several timeline events without a keyboard, and Color Corrector (Secondary) with
  all of VEGAS's controls (`core/secondary.ts`, `ui/controls033.ts`, picks on the preview through
  `core/pickInput.ts`; its VEG import and Re-evaluate). Project format 15 for that one new effect kind;
  no dependency added. The other mobile gaps are a backlog only (below).

## What 0.3.3 changes

- **Cause:** the touch layer (`touchDown`/`touchUp` in `ui/timeline.ts`) turned one finger into a pan or a
  replacing tap, and a selected event's body or a handle into a mouse edit. Ctrl+click, Shift+click and the
  band needed a keyboard or a mouse; a tap also never set the Shift+click anchor.
- **Two tools** (timeline toolbar, first: **Edit** and **Select**; Edit › Edit Tool and Selection Tool; the
  owner's design). The Edit Tool is the timeline as before. With the Selection Tool, one finger or a click on
  the event lanes only selects: a **tap** toggles (`App.toggleSelect`, as Ctrl+click) and a **drag from
  anywhere**, an event included, draws the desktop band (`moveBand`, the same code; Ctrl's base with **Add**).
  Options: **Range** (taps are Shift+click, Ctrl+Shift+click with Add, from a first tap drawn dashed; **New
  start**), **Add**, **All**, **Clear** (ids and anchor; the time selection stays). **Edit** goes back with
  the selection kept. Taps resolve on release within 10 px (4 px for a mouse); a press that moved is a box; a
  press that a long press or menu took, or that closed a menu, is nothing. Two fingers pan and pinch as before;
  a second finger, a cancel, a lost pointer, Esc, a density change or another project cancel a box and restore
  the selection from before it (never into another project). The toolbar's transport yields its place while
  selecting.
- **Shared range code:** `core/selection.ts` (`anchoredRange`, `resolveAnchor`, `anchorAt`): Shift+click and
  Range use it. The anchor now carries its track's id, so a moved track keeps it and a deleted one ends it
  (0.3.2 kept a bare index, which pointed at whatever track took that place).
- **Normal touch:** a tap sets the anchor a click sets; a finger that went beyond the tap distance and came
  back is no longer a tap; a long press's lift is no tap after the browser's own long-press menu either.
- **Tool state** lives in `TimelineView` (not a preference, not in the project, not in history); a new
  project and a reload start with the Edit Tool.
- **Docs:** Help (timeline, devices, history), README, the shortcut Reference's Esc, AGENTS.md.

## Verified here (Linux VM; executed this session)

- Node 22.18.0 (pinned). See the handoff for the exact counts of `npm test`, `check_v033.py` and the
  regressions run.

## Mobile parity backlog (findings only; not in 0.3.3)

- Keyframe multiselection (`ui/keyframes.ts`, `ui/trackMotionWindow.ts`: Shift/Ctrl selection, modifier wheel).
- Mask editing (`ui/maskEditor.ts`: Shift adds/removes anchors, Alt splits handles, Shift/Ctrl transforms).
- Pan/Crop and Track Motion precision modifiers (constraints, aspect, rotation snapping).
- Timeline conveniences: Shift's snapping inversion while dragging, Shift's 10-frame steps, Shift+click on
  the ruler to extend the time selection (fields and menus do the same jobs).
- Gesture ergonomics in the detailed editors (handle sizes, pinch zoom); phone layout (deferred).
- Platform limits: External Video Preview's pop-up, file picking and saving, codecs and render capacity.

## For the owner: what is needed to conclude 0.3.3

1. The M1 iPad acceptance run without keyboard or mouse (the handoff's checklist).
2. Review of the drafted Help wording, then Release Control verify → preview → go-live.

## Decisions taken without the owner's guidance (reversible)

1. Add is on whenever the Selection Tool is chosen, so a box or a range extends what taps built; off, they
   replace (as a plain band and Shift+click do).
2. Range stays an option of the Selection Tool (taps mark its ends; a drag is still a box), so Shift+click
   has a touch equivalent.
3. The toolbar's transport is hidden while selecting, so tablet toolbars keep their rows (the preview's
   transport stays). The Edit/Select pair costs 12 px of timeline height in iPad landscape (60 → 72 px).
4. A tap on an empty lane moves the cursor and leaves the selection alone; toggling an event does not move
   the cursor (Ctrl+click does when it adds).
5. With the Selection Tool the mouse follows it too (clicks toggle, drags draw a box from anywhere).
6. A long press with the Selection Tool adds the event to the selection for its menu instead of replacing it.

## Where things stand (0.3.2)

- **Version:** 0.3.2 (`package.json`, `APP_VERSION`; `.sbx` files record `SandBox 0.3.2`). **A local
  candidate on branch `0.3.2`: not accepted by the owner, not pushed, not published.** Production stays
  0.3.1 until the owner approves the exact commit through Release Control (`docs/release.md`).
- **Base:** `main` at `eba275e` (0.3.1 as launched, the release-workflow audit fix and the Discord link).
- **Project format 14, unchanged. Engine untouched:** `src/core`, `src/render` and `src/audio` have no
  change; `src/engine/player.ts` changed only its transport states (a start can be called off), and
  `src/media/library.ts` only what an undecodable stream's message says. The 0.2.8 timing oracle
  (`check_v028.py`) passes on the candidate. No dependency was added or upgraded.

## What 0.3.2 changes

- **Firefox sliders:** Gecko's range pseudo-elements were never styled, so Firefox drew no track and a
  round thumb. Now styled like Blink and WebKit, in rules of their own; touch sizes and a disabled look too.
- **iPad layout and touch:** track rows are taller with touch-sized controls (one height function for
  headers, lanes, hit-testing, drops and scrolling), so header controls no longer reach into the next
  track (they did by up to 49 px; a compact audio track starting a group by 7 px). The header and toolbar
  columns share one width. On tablet-sized windows with touch controls the top toolbar, the timeline
  toolbar and the preview's bars wrap instead of hiding commands. The upper panes give way before the
  timeline when a saved split or side width no longer fits (rotation, a smaller window). The effect
  browsers keep at least 132 px for their list and presets (their description took it all in a short
  pane: the owner's "only after resizing a window"), with one scrolling row of category chips on touch.
  Floating windows come back fully on screen when shown or when the viewport changes.
- **Event Pitch:** a window (timeline toolbar › Pitch, labelled on touch; Edit › Event Pitch…) with steps
  of a cent, a semitone and an octave from each event's own pitch, a typed value for all (with a ± button
  for number pads without a minus), Reset to 0, mixed selections shown as such. Same App operations and
  history as the keys; no new processing.
- **Space bar:** Play/Pause (default, as before) or Play/Stop, from a toggle beside the preview transport
  and Settings › Preview & Performance. Stop everywhere returns to where that playback started (the
  preview's Stop went to 0). A second press during the start's preparation calls it off.
- **Effect browsers:** a tap chooses a preset; Apply, the chosen row's +, Enter and double-click apply that
  preset (Apply always applied the first one before, so a finger could not apply any other). Show
  Descriptions in the browser's menu and Settings › Workspace.
- **HEVC:** investigated (below). Messages now name the codec, HEVC profile and codec string, say what was
  kept, and suggest converting to H.264/AAC MP4; Replace Media and locating a VEGAS entry say why they
  refuse such a file.
- **Docs:** the support table (M1 iPad Safari highly recommended, iPhone not recommended for now, Opera
  untested), Help chapters for the new behaviour, README (status, the live address), homepage.

## HEVC: what the evidence says

The import path asks WebCodecs about each file's own configuration (Mediabunny's `canDecode`: the codec
string from the file's `hvcC`, its size and description), so a refusal is the browser's. Synthetic
fixtures (`make_media.sh`: H.264 control; HEVC Main as hvc1 and hev1, Main 10, Main in Matroska):

| Engine (Linux, this session) | WebCodecs for HEVC | SandBox |
|---|---|---|
| Chrome 158 (software) | not supported | sound only, message names `HEVC (H.265) Main, hvc1.1.6.L63.90` |
| Firefox 155 (Playwright) | not supported | the same |
| WebKit 26.6 (Playwright) | supported | every fixture imported whole; the preview drew frames |

So where the browser decodes HEVC, SandBox does; no integration defect was found. The reporter's clip and
machine were not available, so the cause of that report is **unconfirmed**; it is consistent with Firefox,
whose WebCodecs did not offer HEVC in the build tested (Mozilla tracks it in bug 1942421). Not done, as it
needs the owner's approval: a software decoder (FFmpeg WASM or similar: size, patents, licensing).

## Verified here (Linux VM; executed this session)

- `npm ci` on Node 22.18.0 (the pinned version). `npm test`: **559 tests, 558 pass, 0 fail, 1 skipped**
  (baseline on `main`: 553, 552 pass, 1 skipped, with the owner's `.veg` corpus present; the skip needs
  0.2.5-imported `.sbx` files). The 6 new tests are `tests/v032.test.ts`; one of them fails on 0.3.1's
  stylesheet, as it should. `npm run check`, `npm run build`, the dist audit: clean.
- `check_v032.py` (new, Chrome 158, Firefox 155 under Xvfb, WebKit 26.6): see the handoff for the count.
- Regression on the candidate: `check_v028.py` all pass (timing oracle), `check_v031.py` 63/63,
  `check_v030.py` 93/94 (C "search narrows the contents" fails on `main` too), `check_v024.py` A, D, E, F
  43/43, `check_v021.py` 48/48, `check_v027.py` 58/58, `check_export.py` pass, `monkey.py` seeds 3 and 7 with
  no failures. `check_v012.py` and `check_v013.py`: only failures that `main` has too (Replace Media's
  reference size with this fixture; a 0.1.3 transition-search expectation older than 0.2.7's catalogue).
- `check_v030.py` D's tablet pan now starts from a point that is not a handle: taller touch rows put an
  event's level line where 80 % of the canvas used to be empty.

## For the owner: what is needed to conclude 0.3.2

1. The M1 iPad checklist (the handoff has it), including dragging Level/Vol/Pan with a finger (Playwright
   cannot drag a finger in WebKit; it was checked with Chrome's touch events).
2. Firefox on Windows: the sliders (Chorus in Audio Event FX, the track headers).
3. TEOX¹–³ in VEGAS terms are unaffected by construction (no engine change, the oracle passes); the
   owner's own TEOX project was not available here, so the owner-reference run is pending.
4. HEVC: DLL333's clip, browser and machine, if the report should be confirmed.
5. Review of the drafted Help and README text, then Release Control verify → preview → go-live.

## Decisions taken without the owner's guidance (reversible)

1. Stop when nothing plays does nothing (and is disabled); it no longer goes to 0. Home goes to 0.
2. The event context menu still has no pitch commands (0.1.3's rule, `check_v013.py` 10); the touch way is
   the labelled toolbar button and the Edit menu.
3. On tablet-sized windows with touch controls the timeline toolbar wraps to a second row (about 36 px of
   timeline height) rather than scrolling sideways with hidden buttons.
4. With descriptions hidden, the Apply row names the component and preset; with them shown, the preset
   and the mouse hint (the hint is left out with touch controls).
5. Floating windows are brought fully inside the viewport whenever shown or resized (only a drag may
   leave part outside), where before only 96 px of the title bar was kept.
6. A compact audio track that starts a track group is 10 px taller (its group bar overflowed by 7 px);
   compact video rows keep their height.

## Where things stand (0.3.0)

- **Version:** 0.3.0 (`package.json`, About, `.sbx` files record `SandBox 0.3.0`). **A local release
  candidate: not accepted by the owner, not published.** 0.3.0 is concluded only by the owner's
  acceptance (below) and published only on the owner's explicit authorization.
- **Base:** 0.2.8 as published (`11f1dab`), **accepted by the owner on 2026-12-18** (TEOX¹–³ timing as
  VEGAS's). Continued on branch `0.3.0`; the commits are in `sandbox-history-0.3.0.bundle`. **Nothing
  was pushed, merged, deployed or published.**
- **Project format 14, unchanged.** No engine change: `src/core`, `src/render`, `src/audio`,
  `src/media` are untouched; `src/engine` gained only the temporary render file (export) and a pause
  when the system takes the audio away (player).
- **Dependencies:** none added or upgraded (Mediabunny 1.66.5, TypeScript 7.0.2, Vite 8.4.1). The new
  GitHub workflows use GitHub's own `actions/checkout` (v4.4.0), `actions/setup-node` (v4.4.0) and
  `actions/upload-artifact` (v4.6.2), pinned to their commits (owner approval requested, below).

## What 0.3.0 adds

- **Settings & Configurations** (Options menu, Ctrl+,, toolbar, Welcome): every application
  preference in eight searchable groups, each with what it does, where else it is set, and whether it
  reaches renders (Bypass All Audio FX, and the WAV bit depth Render As starts with) or only what is
  heard. Menus, toolbar, keys and the
  window are the same values. Project settings stay in Project Properties (linked).
- **Accent color:** any RGB color (picker, HEX, RGB text, swatches), validated, reset, kept; applied
  to the CSS and to every canvas the interface draws (timeline, keyframes, Pan/Crop, masks, Track
  Motion, preview guides), never to pictures. Dark or dull colors are lightened where drawn as lines
  (3:1 against the panels); fills get black or white text by contrast. The default looks as before.
- **Control size:** compact, touch, or automatic (touch when the only pointer is a finger).
- **Configurations:** window layouts (apply, save, rename, duplicate, delete), render setups (rename,
  duplicate, delete), new-project and track defaults (show, reset), settings profiles (named
  snapshots), **backup to a file and restore** (chosen scopes; merge keeping yours, merge with the
  backup's winning, or replace; newer and damaged files read safely and reported), scoped resets.
- **Persistence:** stored settings are read before the workspace is built (no late overwrite);
  records carry a schema; a newer SandBox's fields are kept; tabs share setting changes; **autosave
  is per tab** (a second tab no longer replaces the first's recoverable work, and editing while the
  restore offer shows no longer destroys it); storage failures are reported once and shown in
  Settings › Storage & Recovery with quota, persistence and the last autosave.
- **Welcome window** (startup, Help › Welcome): Open VEGAS Project, Open SandBox Project, recent
  projects, New Project, recover autosaves of closed tabs, Settings, Help, what this browser limits,
  and the "show at startup" choice. A cancelled picker changes nothing.
- **The owner's logo** (from the owner's own files, transparent padding cropped, never redrawn): page
  icons (32/48 px and the touch icon on the workspace's dark square so the white art reads on light
  browser chrome), the editor header (wordmark; icon on narrow screens), Welcome, About, the unsupported
  page, homepage, help pages, social preview, README.
- **Help & Introduction** (F1): a floating, searchable window with the owner's guide (none yet: see
  below) and a generated **Reference**: keyboard shortcuts, every component with its category and
  description, and this browser's measured capabilities. Works without a GPU (also on the
  unsupported-browser page). The same chapters become public pages at `/help/`.
- **Report a Bug or Send Feedback** (Help menu): where and how to report, optional diagnostics the
  person reads and copies (version, browser, GPU, measured formats, storage state, project shape,
  recent errors; file, media and track names and paths replaced). Nothing is sent by SandBox. GitHub
  issue forms added (`.github/ISSUE_TEMPLATE/`).
- **Capabilities measured**, not guessed (`src/capabilities.ts`): decoders and encoders by
  WebCodecs/Mediabunny, file pickers, origin private file system writes, clipboard, storage, locks.
- **Phones and tablets:** one app and model; the narrow layout stacks preview over timeline and opens
  the side pane and Master Bus over the preview; windows and dialogs fit the screen; safe areas;
  touch-sized controls; on the timeline a finger pans (empty rows and unselected events; a tap
  selects), pinches to zoom, double-taps, and edits selected events and handles; a long press opens
  any context menu (which is how media, effects and transitions are added without drag and drop).
- **Renders without a save picker** (Firefox, Safari, phones) stream to a temporary file on disk
  (origin private file system) and are downloaded, instead of being held in memory; the Render window
  states the expected size and warns when it may not fit; temporary files are cleaned up.
- **Playback** pauses where it was heard when the system suspends or interrupts the audio.
- **Update notices:** the editor compares its build with the site's `version.json` (at most hourly)
  and offers a reload; it never reloads by itself, saves the autosave first, and warns during a render.
- **Site:** public homepage `/` (no editor code), editor `/editor/`, help `/help/`, `robots.txt`,
  `sitemap.xml` and canonical links in production builds only (from `SANDBOX_SITE_URL`), `noindex` on
  previews and local builds, `version.json`, security headers with a CSP the editor runs under.
- **Release control** (`docs/release.md`): Cloudflare Pages builds `release` (production) and
  `preview` (private) only; the manual Release Control workflow verifies an exact `main` commit (tests,
  production build, dist audit) before moving either, tags every go-live for rollback, and switches
  maintenance mode; a Pages Function answers 503 with Retry-After for `/editor` during maintenance.

## Decisions taken without the owner's guidance (reversible)

1. **WebM is not re-listed in Render As**, though the engine still writes it: it was removed by the
   owner's 0.2.0 specification. Where a browser has no H.264 encoder, WAV and FLAC remain; say if WebM
   (VP9/Opus) should return as the fallback for such browsers.
2. **Homepage and README wording** is short factual text I drafted as interface copy, for you to
   replace or approve; the issue forms' labels likewise. No guide prose was written.
3. **Automation skips the Welcome window** (`navigator.webdriver`), so the existing browser checks run
   unchanged; `?welcome` forces it.
4. **The release model** (deployment branches moved only by a manual workflow, KV maintenance switch)
   was chosen because it needs no new dependency (no `wrangler`) and no paid feature.
5. **On touch, a finger on an unselected event scrolls** rather than moving the event (a tap selects
   it; then it drags). With a mouse nothing changed.
6. **`window.sandbox`** (the test hook) is not set on the production site for ordinary visitors.

## Verified here (Linux VM, headless Chrome 158, software WebGL; executed this session)

- `npm test`: **537 pass, 0 fail, 1 skipped** (538; the owner's `.veg` fixtures present; 0.2.8 was 517 + 1
  skipped: the 20 new tests are `tests/v030.test.ts` and `tests/site.test.ts`). No existing test changed.
  `npm run check` and `npm run build` clean.
- **Locked engine:** `check_v028.py` **all pass** on this build (the timing oracle: PCM and three AAC
  layouts read at lag 0, frames on their expected index, the subclip past the file, five generations of
  renders put back in, the stated 2112-sample lead-in). Together with the untouched engine sources this
  is the evidence that 0.2.8's accepted source timing is unchanged. No new codec path was added.
- `check_v030.py` (new): **94 of 94** after the review fixes (92 before), served with the production CSP: Welcome, multi-tab recovery,
  Settings, accent on CSS and canvas but not pictures, persistence across reloads, Help, feedback,
  About, phone portrait and landscape and tablet layouts with touch pan, pinch and long-press,
  layouts and settings changed in two tabs at once,
  homepage and routes, the unsupported page, a render without a save picker read back by ffprobe,
  and restoring a newer backup.
- Earlier suites on this build: `check_export.py` pass; `check_v027.py` 58/58; `check_v024.py` A and D
  30/30; `check_v022.py` P 14/14 and T 24/24; `monkey.py` seeds 3, 7, 11 and (after the review fixes) 5,
  700 random steps: every reopen exact, redo restores the end, no errors. `check_v028.py` and
  `check_v030.py` were run again after the review fixes: all pass.
- `tools/site/audit-dist.mjs`: 26 files, 9.5 MiB (largest: the 7.5 MB source map, under Cloudflare's
  25 MiB); no private files or paths.
- **Startup** (navigation to a usable editor, 8 loads each, same machine): 0.2.8 median 688 ms (first
  visit) / 741 ms (stored settings); 0.3.0 673 / 696 ms. The storage read before building the
  workspace costs nothing measurable here. JavaScript: 2.02 MB (0.2.8: 1.95 MB), CSS 45 KB (33 KB).
- **Emulated viewports are not devices:** the phone and tablet checks prove layout, touch event
  handling and CSS; they say nothing about Safari, iOS memory, real GPUs or codecs.

## Independent review

A separate agent session (the same model family, not a person), given only the diff, the
specification, the protocol and AGENTS.md, reviewed 0.3.0 and ran the checks itself. It confirmed
the Markdown escaping, the Function's maintenance and headers, the workflow's input validation and
main-ancestor check, the 0.2.8 preference and autosave migration, the temporary-file cleanup, the
unchanged desktop mouse handling, and that no guide prose is published. It found 14 issues, four
material; all were fixed and retested:

1. The release workflow set `GITHUB_SHA`, which GitHub ignores: `version.json` named main's head and
   the audit refused every rollback and any go-live of an older commit. The verified commit now
   travels in `SANDBOX_COMMIT` (unit-tested).
2. Per-tab autosaves accumulated forever. Records of closed tabs whose project was saved to its file
   are pruned at start, and a tab closing with nothing unsaved removes its own.
3. Two tabs overwrote each other's layouts, presets, profiles, recent projects and defaults (each wrote
   back its own old list), and preferences were broadcast whole. Every stored list is now re-read when
   another tab writes it; preferences travel as patches (two new browser checks).
4. No `404.html`: Cloudflare would answer unknown paths with the homepage and status 200. Added.
5. Settings rebuilt its lists on every repaint (playback, notices), swallowing clicks and focus: now only
   when a list changes.
6. Restore › Replace could empty the presets when none in the backup were usable: presets are validated
   first, the usable count is shown, and a list is never replaced by an empty one.
7. A render to the temporary file could be reported done when the browser had not let the late download
   start: the notice now keeps a Download button while the file is kept.
8. Lifting the finger after a long-press menu also counted as a tap: no longer.
9.–14. Recovery read in one transaction; stale Render details; the default accent's exact former
   colors restored (two shades); redaction now covers every file the session touched and more path
   forms, and personal identifiers were removed from a test and the audit script; support claims
   corrected; the rollback tag is pushed before production moves; actions pinned by commit; a slow
   storage open is retried instead of remembered.

## Browser and device support (what is known, and how)

| Combination | Status |
|---|---|
| Chrome/Edge desktop (Windows) | The owner's accepted platform through 0.2.8; 0.3.0 to be confirmed by the owner. |
| Chrome 158 Linux (headless, software GL) | Verified this session (all checks above). No AAC encoder on Linux: MP4 renders carry Opus. |
| Safari 26+ macOS / iPadOS / iOS | Per Apple's release notes: WebCodecs audio and video, AAC encoding, file streams to the private file system. **Unverified**: the owner's M1 iPad and iPhone 16 Pro tests decide. |
| Firefox 130+ desktop | Per Mozilla and MDN: WebCodecs; no AAC encoder (MP4 with Opus); no save picker (downloads). **Unverified.** |
| Chrome Android | Expected as desktop Chrome; **unverified**. |
| Firefox Android | No WebCodecs: the editor shows the unsupported page; homepage and help work. |

## For the owner: what is needed to conclude 0.3.0

1. **Write the Help chapters** (`docs/help-outline.md`: twelve chapters, file names, the Markdown that
   works, questions per chapter). Public launch needs them, or your explicit decision to launch without
   the guide. Put them in `help/`; I integrate them without changing your wording.
2. **Approve or replace** the homepage and README wording, the issue forms, and how the logo looks in
   each place (favicon on its dark square, header wordmark, Welcome, About, homepage).
3. **Approve** GitHub's `actions/checkout`, `actions/setup-node`, `actions/upload-artifact` in the two
   workflows (or ask for an alternative).
4. **Test on your devices** (Windows desktop Chrome/Edge, M1 iPad, iPhone 16 Pro; both orientations
   on the mobile ones), from a local build or the private preview:
   - first start (Welcome), open a `.veg` and a `.sbx` from Files, relink media, play, edit by touch
     (tap, drag a selected event, trim, pinch, long-press menus), Settings (accent, control size),
     render a short MP4 (does it download and play? is the audio AAC?), reload and see the settings
     kept, close the tab during an edit and recover the work, switch apps during playback;
   - note the OS and browser versions, what failed, and anything clipped or unreachable;
   - on Windows, one TEOX render as a spot check of the unchanged engine.
5. **Hosting setup** (`docs/release.md`): GitHub environment and variables, the Cloudflare Pages
   project and its address, the KV switch. Then: `preview` a commit, check it, `go-live` on your word.
6. **Google Search Console** after the first go-live (steps in `docs/release.md`).

## Not done in 0.3.0, and limits

- **The guide itself** (owner-authored; the window and public pages are ready for it).
- **Touch in the detailed editors** (Pan/Crop, masks, keyframe view, Track Motion, curves): they use
  pointer events, so one-finger drags work, but their handles are mouse-sized and they have no pinch;
  the main timeline has the full touch layer. To be improved from device feedback in 0.3.1.
- **Drag and drop from Project Media and the organizers** needs a mouse or a browser that supports
  touch drag; long-press menus (Add at Cursor, Add to selected events) are the touch route.
- **External Video Preview** on phones and tablets is a pop-up window; not designed for them.
- **Offline use / installable app:** not added (would need a service worker; not approved).
- **WebM render** not listed (decision 1); **MP3** still needs the approved encoder extension.
- **Maintenance mode** cannot close tabs already open, and the Function's behavior past Cloudflare's
  free daily Functions quota (100,000 requests) is not documented by Cloudflare.
- Hosted verification (real Cloudflare deployment, 503 headers on the real host, rollback) awaits the
  owner's account setup: the Function's logic is unit-tested locally with Node's own Request/Response.

---

# 0.2.8 (accepted by the owner on 2026-12-18; as written at the end of that session)

## Where things stand (0.2.8)

- **Version:** 0.2.8 (`package.json`, About dialog, `.sbx` files record `SandBox 0.2.8`). **Accepted by the owner on 2026-12-18** after testing TEOX¹, TEOX² and TEOX³ (the corrected source offsets match VEGAS).
- **Base:** 0.2.7 as published (commit `0a8cd492…`, tree `edfdff6…`; the evaluation's "tree" identity is this commit), continued on branch `0.2.8`; the commits are in `sandbox-history-0.2.8.bundle`. **Nothing was pushed, merged, published, deployed or released.**
- **Project format 14** (one field: `event.subclip`, `take.subclip`). 0.2.8 opens formats 1–13 with the meaning they had and saves 14, which 0.2.7 refuses. **Re-evaluate Native Compatibility** offers two new parts.
- **Dependencies:** none added or changed. **No new features**: every change below corrects where SandBox reads its media.

## The TEOX² problem and what caused it

The owner's workflow: import THE EPICNESS OF FLIPPY, replace its media by a clip, render (TEOX¹), replace the media by that render, render again (TEOX²), and so on. SandBox 0.2.7's TEOX² did not match VEGAS's. Measured with `compare_reference.py` (640 × 360, every frame, no alignment; sound against VEGAS's file with its own 2112 samples of AAC priming taken out):

1. **The sound of SandBox's own renders was read 44 ms late in their content (the audio cause).** The owner's 0.2.7 TEOX¹ (Chrome on Windows) has no encoder silence at all: decoded, it matches the engine's own mix at lag 0 (correlation 0.989), and it carries no edit list. SandBox gives AAC that does not say where its sound starts VEGAS's 2112-sample skip (measured on VEGAS's own renders and on fredcrazy.mp4 in 0.2.6), so it skipped 44 ms of real sound, and did so again at every generation: 0.2.7's TEOX² lies 4,225 samples from VEGAS's (correlation 0.11). Read from its first sample, the same file lies where VEGAS's own render of TEOX¹ does (2112, VEGAS's file priming only; correlation 0.57, the rest being TEOX¹'s own processing differences). The file cannot be told from AAC that follows VEGAS's convention by anything standard, so the correction is in the renders: **0.2.8's AAC renders begin with exactly 2112 samples of silence and state them in an edit list** (`leadInFor`, `ExportPlan.leadIn`): what the browser's encoder puts first itself is measured as Mediabunny measures it (`encoderPriming`) and only the rest added, so the stream holds 2112 whatever the platform's encoder. SandBox reads such a file from its first sample; VEGAS's fixed reading lands on the same sample (to be confirmed with the owner's render).
2. **Places a fraction of a microsecond before a frame (video).** 117 of TEOX's 671 picture events store the place in their media they start from 0.1 to 0.33 µs off a frame boundary (rounding added up by splits), 51 of them before it. With media of the project's own rate (any render put back in), SandBox showed the frame before; VEGAS shows the frame from the boundary on. Aligning the places onto their frames, as 0.2.6 did for event edges (`EDGE_UNITS`), improves 46 frames of TEOX² by more than 1 dB (5.2 → 28.7 dB and the like) and makes none worse. Reading every position at the nearest frame instead makes the first generation worse (mean 28.30 → 26.95 dB), so only the boundary rounding is VEGAS's, not a rounding rule.
3. **A reversed subclip past the end of a shorter file (picture and sound).** The reversed subclip of TEOX's Flippin' Burgers is read 49.4 s into the file; a 34.1 s render (or the 30.9 s clip) is shorter. VEGAS shows black and plays nothing there (0.83–1.67 s, both generations); SandBox went round the file. Events of a subclip are now marked (`subclip`) and looping media is not repeated for them.

What was **not** wrong: with VEGAS's own TEOX¹ as the media, 0.2.7's engine already matched VEGAS's TEOX² about as well as the first generation (picture median 32.6 dB; sound at VEGAS's 2112 exactly, as in generation 1); loop periods, whole-sample loops, the 0.82 playback rate, the four linked pairs whose sound and picture start differently (kept: 5.2, 28.7, 33.4, 40.6 ms), the render's frame timestamps and its levels were all right. The rest of the picture difference in the owner's chain is TEOX¹'s own (effects SandBox draws differently, NewBlue, 720p): SandBox's and VEGAS's TEOX¹ differ by 30.3 dB median, and the same engine fed one or the other gives TEOX² 28.6 dB apart.

## Compared with VEGAS's renders

| Comparison | Frames | Mean dB (0.2.7 → 0.2.8) | Median dB | Under 15 dB | Over 30 dB | Sound (correlation, lag) |
|---|---|---|---|---|---|---|
| TEOX¹: fredcrazy.mp4 as the media | 1,022 | 28.30 → **30.60** | 31.48 → **31.80** | 103 → **78** | 595 → **625** | 0.712 → 0.712 (seconds 0 and 1: 0.912/0.951 → **0.996/0.965**) |
| TEOX², VEGAS's TEOX¹ as the media | 1,022 | 31.03 → **33.92** | 32.59 → **33.75** | 149 → **93** | 560 → **604** | 0.766 → **0.776**, lag 2112 (VEGAS's priming) both |
| TEOX², SandBox 0.2.7's TEOX¹ as the media | 1,022 | 22.29 → **24.98** | 19.67 → **21.45** | 235 → **177** | 323 → **354** | 0.11 at 4,225 (unchanged: that file states nothing); **0.571 at 2112** with Sound starts at sample 0 |
| X Goes Crazy, New MAD VEG 3 Remake, CoolVEGReplace, scan (fredcrazy.mp4) | 372 / 384 / 488 / 1,232 | unchanged (39.98, 34.19, 31.19, 38.41) | unchanged | unchanged | unchanged | unchanged |

The owner's 0.2.7 TEOX² file itself measures 19.71 dB median against VEGAS's.

## Verified here (Linux VM, headless Chrome 158 with software WebGL)

- `npm test`: **517 pass, 0 fail, 1 skipped** (518; the private fixtures present; the skipped one needs projects saved by 0.2.5's importer). 0.2.7 on the same fixtures: 502 pass, 1 skipped (503). New: `tests/v028.test.ts` (15). No unit test was changed. `npm run check` and `npm run build` clean.
- `check_v028.py` (new, ffmpeg-made oracle: frames that carry their own index, a chirp per channel): **105 of 105**. A controlled VEGAS project reads PCM, AAC whose edit list states 1024, AAC laid out as 0.2.8 renders it and AAC laid out as VEGAS renders it: every sound event at lag 0 (correlation ≥ 0.9999), every picture event on its expected frame (a place 0.2 µs before frame 40 shows 40; one past the end goes round to frame 10; one in mid-frame shows the frame it is in), a subclip past the file black and silent. Five generations of renders put back in, through the real export, halves swapped each time: frames exactly n × 75 ahead and sound n × 2.5025 s ahead at lag 0, read by SandBox and, independently, by ffmpeg (correlation 0.9996 at the fifth). The stated lead-in adds exactly what it should to the render's edit list (312 → 2424 here: Opus's own 312, this encoder measured at 0 samples first). **This Chrome has no AAC encoder**, so the chain ran with Opus and the lead-in forced on; on an AAC browser the same check requires 2112 in the edit list. The AAC path itself awaits the owner's Windows render.
- `compare_reference.py`: the table above, from this build and a worktree of 0.2.7 on the same fixtures.
- Earlier suites on this build: `check_export.py` pass; `check_v027.py` 58/58 (its format assertion now reads "13 or later", as does `check_v026.py` F's "12 or later": the format number moved, not what they check); `check_v026.py` G 9/9 (Replace Media), `check_v022.py` R 13/13 (Re-evaluate on TEOX through the interface) and N 9/9, `check_v021.py` 48/48.
- **Independent review** (a separate session given the diff and the rules, not this one's conclusions) found no blocker and eight points; all were fixed and tested: Re-evaluate's timing part had read 0.2.8's 20 µs alignment of a rated or velocity event's animation clock as an edit; Places could separate the halves of a split made off the frame grid (pieces of a split now move alike, by the shift the event's own take says); the lead-in did not allow for an encoder that puts silence first itself (now measured); the browser check's lead-in variants were not explicit; other takes' starts; the Pan/Crop window read its frame on the animation clock (it reads the source clock now, as the preview does, and shows none for a subclip past its file); two notices about looping now leave subclips out; the oracle's edit lists now end with their sound.
- **Performance:** the mixer's cost is unchanged (`tests/bench/mixcost.ts`, ten events, 4 runs each side by side: 1.906 against 0.2.7's 1.902 ms a 2048-sample block). Nothing else on a hot path changed.

## Saved projects

- Opening a project saved by 0.2.7 or earlier changes nothing. Re-evaluate Native Compatibility offers **Places in the media a fraction of a microsecond off their frame** (from the project itself: only the source clock moves, keyframes stay) and **Subclips past the end of shorter media** (needs the `.veg`). Each is counted, previewed, one undo step, and offered once.
- **A render made by SandBox 0.2.7 (or earlier) put back in** cannot be recognized: its sound starts at sample 0 and says nothing, like any AAC file. Set *Sound starts at sample* to 0 in its Media Properties, or render it again with 0.2.8. VEGAS's renders and other AAC files are read as before.

## For the owner: acceptance and what is still missing

1. Render THE EPICNESS OF FLIPPY with fredcrazy.mp4 (all five entries, looping) as before: **TEOX¹ (0.2.8)**.
2. Replace the media with that render, render **TEOX² (0.2.8)**; compare with VEGAS's TEOX² at 0.83–1.67 s (black, silent), at events that start reading from a frame boundary, and the sound's alignment overall. Further powers (TEOX³…⁵) the same way.
3. Save, reopen, Re-evaluate a project saved by 0.2.7 (Places, Subclips with the `.veg`).
4. **Missing VEGAS evidence**, in order of use: (a) VEGAS's render of the TEOX `.veg` with its media replaced by your **0.2.8 TEOX¹** (does VEGAS read the stated start the way it reads its own files?); (b) a WAV that VEGAS renders of the three files in `v0.2.8 VEGAS oracle kit` (instructions there), which settles how VEGAS reads AAC edit lists; (c) VEGAS's TEOX³ from its TEOX², if you have it, for a third common-source generation.

## Not done in 0.2.8

- Everything 0.2.7 carried forward (below) except the timing items, deliberately: 0.2.8 adds nothing.
- Forward subclips are treated like the reversed one measured (inferred; no project has one past the end).
- Event looping *within* a subclip (an event longer than its subclip) is not modelled; no project has one.

---

# 0.2.7 (as written at the end of that session)

## Where things stand (0.2.7)

- **Version:** 0.2.7 (`package.json`, About dialog, `.sbx` files record `SandBox 0.2.7`).
- **Base:** 0.2.6 (`e0ced41`), continued in place on branch `0.2.7`; the commits are in `sandbox-history-0.2.7.bundle`. **Nothing was pushed, merged, published, deployed or released.** The owner's projects, renders and clips stay private in the git-ignored `tests/e2e/media/`; only measurements from them are in the docs.
- **Project format 13.** 0.2.7 opens formats 1–12 with the meaning they had (fades stay dissolves, missing plug-ins stay left out, loops repeat by the picture's exact length, text keeps the settings it was saved with) and saves 13, which 0.2.6 refuses. **Re-evaluate Native Compatibility** offers 0.2.7's corrections in seven new parts and two widened ones.
- **Dependencies:** none added. MP3 remains a proposal only (`@mediabunny/mp3-encoder`, not installed). BananaV code reused in 0.2.7 is inventoried row by row in [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md).

## What 0.2.7 changed

| Area | 0.2.6 | 0.2.7 |
|---|---|---|
| Framing (projects from VEGAS) | Edges on edges; media of nearly the frame's shape letterboxed | VEGAS's pixel edges; **Adjust source media** (within 3 %, cropped as VEGAS crops); effects after Pan/Crop on the box's area (`settings.placement`) |
| Replaced media, Maintain aspect ratio on | Fitted inside the old area | The box follows the new shape, as in VEGAS (measured on X Goes Crazy) |
| Pan/Crop | Pivot, smoothness and fill reported, not used | Rotation centre, smoothness and Stretch to fill frame read, drawn and editable (typed fields) |
| Track FX | One list | **After the Composite point** too (`track.postEffects`), with its compositor (Displacement Map) |
| Missing plug-ins | Left out | Left out (policy A, default) or **the chain ends there** (policy B), per project in Project Properties: Live Preview, Apply, Cancel, undo, saved; never switched on automatically |
| Loops | Sound by the picture's exact length | Sound by **whole samples**, as VEGAS (`audio.wholeLoop`) |
| Audio FX | — | **Corrected** ExpressFX Distortion, Chorus, ExpressFX Chorus, Flange (`-2` kinds); oscillators start with the event |
| Transitions | 6 | **25**: 19 new, factory and user presets, typed fields, Live Preview, a **drawn progress curve**; native ones mapped with every record of an edge kept and their progress envelopes (kind 200) |
| Generators | 4 + text | **8**: Noise Texture, Credit Roll, Color Gradient with up to 16 colour stops and elliptical/rectangular modes; Titles & Text with tracking, line spacing, placement, scale, rotation, opacity, reveal, background, outline and shadow |
| Video FX | 72 | **74**: Scene Rotation, Dual Fish Eye Stitching |
| Workflows | — | **Regions** (R; menus; ripple moves both ends), **takes** (Takes submenu, Alt+T), the **velocity line** on events (same state as the Event FX window), **window layouts** (Default Editing, FX Editing, Audio Editing, up to 10 of your own; Ctrl+Alt+D, Alt+1…) |
| Render As | WAV 16-bit | WAV **16-bit, 24-bit or 32-bit float**, kept in setups |
| Re-evaluate | 9 parts | 16: placement, Pan/Crop centres, Track FX after Composite, transitions, regions, takes, generators; framing and sound widened |

## Compared with VEGAS's renders (all five projects)

`compare_reference.py` ([reference-comparisons.md](reference-comparisons.md)), 480 × 270, every frame, no alignment. 0.2.6 measured the same way from its own worktree.

| Project | Frames | Mean dB (0.2.6 → 0.2.7) | Median dB | Frames over 30 dB |
|---|---|---|---|---|
| X Goes Crazy | 372 | 10.62 → **37.51** | 9.78 → **41.56** | 296 |
| New MAD VEG 3 Remake | 384 | 25.48 → **34.20** | 26.49 → **35.59** | 303 |
| THE EPICNESS OF FLIPPY | 1,022 | 25.78 → **28.69** | 28.19 → **32.03** | 610 |
| CoolVEGReplace | 488 | 21.40 → **30.85** | 15.07 → **30.50** | 246 |
| scan | 1,232 | 18.69 → **36.30** | 15.60 → **35.77** | 1,231 |

Sound, VEGAS's 2112 samples of AAC priming removed from its file (SandBox's audio is not moved), correlation per second and level:

| Project | Whole file (0.2.6 → 0.2.7) | Median second | Seconds ≥ 0.9 | Notes |
|---|---|---|---|---|
| X Goes Crazy | 0.41 → 0.41 | 0.39 → 0.39 | 5 → 5 of 12 | Level within 0.1 dB; time-stretched seconds |
| New MAD VEG 3 Remake | 0.85 → 0.88 | 0.92 → 0.96 | 7 → 7 of 12 | Level within 0.1 dB |
| THE EPICNESS OF FLIPPY | 0.69 → 0.71 | 0.79 → 0.85 | 12 → 16 of 34 | |
| CoolVEGReplace | 0.38 → 0.36 | 0.61 → 0.84 | 8 → 8 of 20 | Seconds 8–10 (ExpressFX Distortion) −11 dB → +0.6 dB of VEGAS's level; 15–19 (Flange) 0.08–0.25 → 0.50–0.87. The whole-file figure falls because the now loud distortion, noise-like, dominates it; seconds 0–1 0.58/0.83 → 0.57/0.80 |
| scan | 0.07 → 0.18/0.25 | 0.01 → 0.07 | 0 → 2 of 41 | Seconds 0–1: 0.52 → 0.999 (whole-sample loops); the rest is pitch-shifted, about 1.8 dB quiet |

### What still differs, and why

- **scan's pitch-shifted sound** (most of the file): SandBox's phase vocoder against VEGAS's élastique; about 1.8 dB quieter. A fade-out after pitch shifting behaves as if about 1.3 times longer in VEGAS: found on one place, not implemented (no controlled project yet).
- **TEOX** (frames 8.7–10.4 s, 16.4–17.7 s, 0.8–1.7 s): NewBlue plug-ins and the three unidentified ones, whose layouts are unknown; localized fixes not done.
- **CoolVEGReplace 8.3–11.0 s** (66 frames, median 7.7 dB; the same seconds as the sound's ExpressFX Distortion): the picture there was not localized this session.
- **MAD 12.3–12.8 s:** 15 frames near 13 dB, not localized.
- **Transitions:** no render here has 0.2.7's transitions in it; their drawings are SandBox's, from VEGAS's names and settings.

## Verified here (Linux VM, headless Chrome with software WebGL)

- `npm test`: **502 pass, 0 fail, 1 skipped** (with the private fixtures present); new: `tests/v027.test.ts` (13), `tests/revise027.test.ts` (4); 0.2.6 tests updated only where 0.2.7 deliberately changed what they asserted (corrected kinds, the whole-picture replacement rule, 74 Video FX, WAV setups), each keeping an assertion of the old behaviour where it still applies. `npm run check` and `npm run build` clean.
- `check_effects.py`: **PASS**, every row, including 119 transition rows (every preset of all 19), 7 noise styles, 4 gradient modes with stops, Scene Rotation (3) and Stitching (7).
- `check_v027.py`: **58 of 58**: WAV at 16, 24 and 32-bit float read back by an independent parser (same sound within each format's step); FLAC: this headless Chrome has no FLAC encoder and the dialog says so; MP3 shown as not installed; all 19 transitions in one rendered MP4 (each overlap shows both colours; 17 distinct frames); the Transition window (presets, drawn progress, OK, undo); Noise Texture, Credit Roll, a three-point gradient, outlined text rendered and reopened; regions, takes (menu and Alt+T), the velocity line, saved and reopened; window layouts across a reload; Scene Rotation and Stitching; the Missing plug-ins policy on CoolVEGReplace (Live Preview, Cancel, Apply, undo, save).
- Earlier suites re-run on 0.2.7: v026 52 of 53 in a first run (B skipped for want of the render under its old name; the one failure, D's organizer count, was 74 against 72), then B and D 18/18 (B: New MAD VEG 3 Remake rendered through the dialog against VEGAS's render; F's 0.2.5-made projects are absent here and skipped), v025 71/71 (A and E skipped: fixtures absent), v024 75 + 3 re-run (F and G updated: the organizer applies the corrected kinds; a new Test Pattern is VEGAS's drawing, the bar level belongs to the first drawing; H's playback check failed once while a reference comparison ran beside it and passed alone), v023 44/44, v022 87/87, v021 48/48, v020 67/67, pancrop, export, integrity, timeline, features, owner project (15) and lifecycle (16) with the owner's 0.1.x projects staged from `Sandbox scope ref & misc\tests`. Not run this session: v012–v015, format1, legacy, rotation, sync/scale (they need the 0.1.x builds beside this one or were not touched by 0.2.7).
- **Reports:** `<project>.veg REPORT 0.2.7.txt/.json` for the seven owner projects, in `Sandbox scope ref & misc\my veg file tests\`.

## Performance

`measure_v027.py` on this VM (llvmpipe software WebGL, 2 CPU cores: these say little about a real GPU), paused redraw of a 1920 × 1080 project, median of 10, Auto preview size / Full:

- Halfway through a crossfade: dissolve 25.5 / 135 ms; the 19 new transitions 35–65 / 157–354 ms, Portals 120 / 668 ms (its many shapes). The wipes cost about twice a dissolve here: each draws through the shared 0.2.7 program with its table and a copy of the picture behind; not optimized this session.
- One 1280 × 720 clip with Scene Rotation 28.6 / 162 ms, Stitching 28.5 / 161 ms.
- Generators alone: Noise Texture with 5 layers 16.3 / 88 ms, Credit Roll 15.7 / 89 ms, a 5-point Color Gradient 16.4 / 87 ms, Titles & Text with outline and shadow 17.1 / 87 ms.

A real-GPU run (RTX 4070) is still to do: `SANDBOX_GPU=1 python3 tests/e2e/measure_v027.py`.

## Decisions made without the owner's guidance

- **Policy A stays the default** for missing plug-ins; policy B lists the unidentified plug-ins first (VEGAS most likely lacked those too) and is never set by an import or Re-evaluate.
- **Noise Texture's noise is SandBox's own** (a hashed gradient noise): BananaV's tables are VEGAS's data and were not copied.
- **Transitions are drawn SandBox's way**, from VEGAS's names, settings and presets; to be checked against a VEGAS render.
- **Takes of media not in the project** come in as media entries (offline until located), as the import makes them.
- **FLAC** stays dependent on the browser's encoder (no FFmpeg.wasm).
- **The fade after pitch shifting** (scan) was recorded, not implemented.

## For the owner

- To check the transitions: a short VEGAS project with each transition between two colours, rendered, would let `compare_reference.py` measure them.
- NewBlue: one VEGAS project per NewBlue plug-in at a few settings, with VEGAS's render, would let their layouts be established.
- The MP3 encoder (`@mediabunny/mp3-encoder`) needs your approval before it is installed.

## Not done in 0.2.7 (carried to 0.2.8)

- Starburst as a corrected kind (VEGAS's star-kernel convolution), Radial Pixelate's mapping, TV Simulator's Bad Sync, MAD and TEOX localized fixes, scan's 214 legacy Linear Blurs verified against the render, Film Effects' particles against a render, effect keyframes on the frame VEGAS rounds to (CoolVEGReplace frame 339).
- Animated TV Simulator in MAD and animated Color Curves were not re-measured beyond 0.2.6's work.
- NewBlue layouts, the three unidentified classes, Master FX, master automation, undersampling: no sample to establish them.
- A real-GPU performance run.

## Inventory for 0.2.8 (prioritized)

1. The fidelity items above, each with a controlled project and an unrelated one.
2. Transitions against one VEGAS render per kind.
3. NewBlue's legacy plug-ins from controlled projects.
4. Master FX, automation and undersampling once a sample has them.
5. MP3 (after approval), a render queue.
6. Busses and a mixing console, 3D Track Motion, Smart Zoom, Video Stabilization's analysis.
7. Real-hardware performance (RTX 4070).
8. The logo checkpoint before any launch.

---

# 0.2.6 (as written at the end of that session)

## Where things stand

- **Version:** 0.2.6 (`package.json`, About dialog, `.sbx` files record `SandBox 0.2.6`).
- **Base:** 0.2.5 (`2178d0f`), continued in place (same architecture); the stage commits are in `sandbox-history-0.2.6.bundle`. **Nothing was pushed, merged, published or released.** The owner's `.veg` projects, renders, clips and pictures stay private, in the git-ignored `tests/e2e/media/`; only facts from them are in [veg-format.md](veg-format.md).
- **Project format 12.** 0.2.6 opens formats 1–11 with the meaning they had and saves format 12, which 0.2.5 refuses with its "newer SandBox" message. Opening an older project changes nothing; **Re-evaluate Native Compatibility** offers the corrections, part by part.
- **Dependencies:** unchanged; none added. **BananaV's processing code is used** for many effects (approved for 0.2.6): what, from where, changed how and checked how is in [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md).

## What 0.2.6 changed

| Area | 0.2.5 | 0.2.6 |
|---|---|---|
| Source time of events with a playback rate | Read at offset + time × rate | **(offset + time) × rate**, as VEGAS does; the single largest cause of wrong pictures and sounds in New MAD VEG 3 Remake |
| Looping | Picture and sound each by its own length | Both by the picture's length; AAC starts where VEGAS starts it |
| Events a few microseconds off their frame | Shown one frame late | Shown on their frame; fades that short are dropped |
| Velocity envelope (kind 202) | Kept, not applied | Imported; its own row in the Event FX window's keyframe view |
| Smart resample | Off | Mixed as VEGAS mixes, per event |
| Maintain aspect ratio off | New media kept its shape | It fills what the old picture filled; with it on, it is fitted inside |
| Video levels | Full range always | 16–235 for projects saved before VEGAS Pro 18 (Project Properties › Video) |
| Color Curves | Static; steep handles cut | **Animated**: keyframes hold whole curves per channel; native keyframes read; handles past the graph kept |
| Video FX | 42 | **72**: 25 core ones and 5 advanced (Mesh Warp, Bézier Masking, Color Match, Flicker Control, Color Grading) |
| Corrected Video FX | — | TV Simulator, Levels, Color Corrector, Chroma Keyer, Sharpen, Newsprint, Film Effects (with particles), Swirl, Pinch/Punch, Spherize, Gradient Map, Wave, Bump Map, Cookie Cutter, Border, Lens Flare, Unsharp Mask: new kinds, the earlier ones kept for the projects that have them |
| Audio FX | 20 | **51**: 31 new with VEGAS's controls, ranges and factory presets; Pitch Shift's Preserve duration and Time Stretch built as VEGAS builds them |
| Render As | The project's size and rate | Own size, frame rate, shape (letterbox, crop, stretch) and bit rate; saved output setups |
| Re-evaluate | Adds what was kept | Also **corrects** what 0.2.0 to 0.2.5 imported, in nine parts the user ticks; some need the original `.veg` |
| LUT | — | `.cube` files, checked and kept in the project |

Organizers: 72 Video FX; 49 Audio FX rows, which are the 48 chain effects and Event Pitch (the 51 also count the three track tools, shown on audio tracks). Every effect has typed fields, reset, bypass, factory presets where VEGAS has them, user presets, Live Preview and keyframes for what can be animated.

## Compared with VEGAS's renders

**THE EPICNESS OF FLIPPY** (1,455 events; the clip looped in place of every file), 480 × 270, every frame: mean luma PSNR **13.4 → 24.6 dB**, median **11.9 → 27.3 dB**. An untouched picture reaches 29 dB through both renders' H.264. Effect by effect: the table in [veg-format.md](veg-format.md) ("Effects compared with VEGAS's render").

**New MAD VEG 3 Remake**, 1920 × 1080, 384 frames: mean **14.1 → 25.7 dB**, median 26.8. Sound: correlation **−0.03 → 0.89** once VEGAS's own 44 ms of encoder delay is taken out, level −20.8 → −15.0 dB (VEGAS −15.1).

**TV Simulator Research** (lossless frames): unchanged frames 138 dB; Aperture Grill 43–48, Interlacing 52, Phosphorescence 41–52, Scan Phasing 28–59 dB; Vertical Sync exact; tears and static agree in their statistics (VEGAS's own noise differs between renders).

**Deform Research:** as 0.2.5 left it (its Deform is unchanged). **X Goes Crazy, CoolVEGReplace and scan** have no VEGAS render: their figures rest on the rules the others settled.

### What still differs, and why

- **NewBlue's effects** (67 events): kept, not drawn.
- **Effects after a plug-in VEGAS lacks:** the owner's VEGAS stops the chain there, so three events of Flippy show less in its render than in SandBox. SandBox draws what the project asks for (see "For the owner").
- **Newsprint** (17.4 dB) differs in dot size by a fraction of a pixel; Threshold and Convolution Kernel at edges the size of a pixel.
- **Time-stretched sound** (99 events of New MAD VEG 3 Remake): the same spectrum and level, another wave form.
- One black frame of VEGAS's render (Flippy, frame 25) is VEGAS's own.

## Verified here (Linux VM, headless Chrome with software WebGL)

- `npm test`: **485 pass, none skipped** (with the private fixtures present). `npm run check` and `npm run build`: clean (Vite's note on chunk size only).
- `check_effects.py`: every video effect, GPU against the CPU reference, within the tolerance stated per row.
- `check_v026.py`: **81 of 81**: renders with their own size, rate and shape; New MAD VEG 3 Remake beside VEGAS's render; Color Curves from the window to the rendered file; all 37 new or first-corrected video effects and 32 audio effects through the interface, saved, reopened and rendered; recovery of projects 0.2.5 wrote; Replace Media with other shapes, rates and lengths.
- `check_v014.py` (69), with the 0.1.3 build beside this one: the owner's project opens unchanged, **all 304 preview frames have identical RGB**, its rendered sound is identical, and the render matches the owner's own 0.1.3 render.
- `check_owner_project.py` (15) and `check_lifecycle.py` (16) with the real source `fredcrazy.mp4`; `check_format1.py` (14) with the 0.1.1 build, and `check_legacy.py` (8) with the 0.1.2 build: 304 frames and the sound identical, before and after Replace Media.
- The other suites: v012 (68), v013 (46), v020 (67), v021 (48), v022 (87), v023 (51), v024 (87), v025 (82), export (12), integrity (19), pancrop (47), features, timeline, rotation, sync/scale: all pass. Where a check named an effect kind that 0.2.6 corrected, it now names the new kind; projects older than 0.2.6 are checked from files 0.2.5's own importer wrote.

### The owner's `.veg` projects

Structure unchanged: 44 tracks and 10,998 events in all (scan 24 / 7,943, THE EPICNESS OF FLIPPY 7 / 1,455, CoolVEGReplace 7 / 774, X Goes Crazy 2 / 628, New MAD VEG 3 Remake 4 / 198). The new reports (a JSON and a text file per project, as for 0.2.5; the JSON also holds the Current report) were made by the app's own report code.

| Project | Findings processed / inferred / partial / kept: 0.2.5 | 0.2.6 |
|---|---|---|
| THE EPICNESS OF FLIPPY | 2,601 / 258 / 264 / 75 | 2,855 / 268 / 0 / 75 |
| New MAD VEG 3 Remake | 230 / 4 / 0 / 0 | 233 / 1 / 0 / 0 |
| CoolVEGReplace | 19 / 6 / 3 / 3 | 22 / 6 / 0 / 3 |
| X Goes Crazy | 340 / 96 / 1 / 0 | 425 / 11 / 1 / 0 |
| scan | 28 / 224 / 1 / 0 | 28 / 224 / 1 / 0 |
| Deform Research | 17 / 3 / 0 / 0 | 17 / 3 / 0 / 0 |
| TV Simulator Research | — | 27 / 0 / 0 / 0 |

An effect counts as processed only where its record names its parameters (OFX) or a VEGAS render confirmed how SandBox reads and draws it; the report says which.

**Recovery.** Projects written by 0.2.5's own importer, corrected with their `.veg`, equal a fresh 0.2.6 import on all seven files; a second Re-evaluate offers nothing. Parts and counts:

| Project | Corrected |
|---|---|
| scan | timing of 6,119 events, edges of 8, Smart resample on 6,738, video levels (about 0.5 s) |
| THE EPICNESS OF FLIPPY | edges of 299 events, 12 Color Curves, 87 effects, 705 Pitch Shifts, timing of 1, video levels |
| New MAD VEG 3 Remake | 157 Pitch Shifts, 3 TV Simulators, timing of 11 events, velocity of 1, Smart resample on 99, video levels |
| X Goes Crazy | edges of 144 events, 21 effects, timing of 2, Smart resample on 314, video levels |
| CoolVEGReplace | edges of 88 events, 1 Color Curves, 3 effects, 3 Pitch Shifts, Smart resample on 274, video levels |
| TV Simulator Research | all 27 TV Simulators (6 of them kept unread by 0.2.5) |
| Deform Research | nothing to correct |

### Research outcomes

- **Transition progress (200)** is told apart from velocity (202); no project here has one.
- **`2246E033`, `8EFD2490`, `4F0EAA90`:** still unidentified; layouts noted. They are in no public list, not in BananaV and not in the owner's VEGAS.
- **Displacement Map as a Track FX** (CoolVEGReplace): still kept; no render of that project exists.
- **Regions, Master FX, effect automation, OFX Bézier keys, the project's tempo:** no file here has any, so nothing can be read from evidence.

**Specialized effects: what each would take.** Only researched, as specified. BananaV's versions are its own work, not VEGAS's, except where said.

| Effect | Needs | Judgement |
|---|---|---|
| Scene Rotation | One pass: a turned sphere, read bilinearly | **Ready to build**; BananaV has VEGAS's math |
| Stitching (dual fish-eye) | One pass: two fish-eye circles to a sphere | **Ready to build**; test footage needed |
| Stereoscopic 3D Adjust | One pass: a perspective map; Auto Correct needs feature matching | Buildable for 2D projects; of little use without stereoscopic projects |
| Smart Zoom | Two passes (Lanczos, four lobes) | Buildable; VEGAS's enhancement is a learned filter that cannot be read, a plain one would replace it |
| Video Stabilization, Stabilize | **Motion analysis** of a whole clip: decoding, feature tracking (C to WASM or a compute pass), stored motion data, progress and cancel | The largest piece; the drawing itself is one pass. Worth a version of its own |
| 360° Video Stabilization | The same analysis, for turns of a sphere | After both |
| Optical Flow Motion Blur | Dense flow between neighbouring frames in the render path | Possible in WebGL2 at reduced size; first needs the previous and next frame in an effect pass |
| Optical Flow Slow Motion | Flow plus frames made in between, and event lengths | After Motion Blur |
| AI Smoothen, Sharpen, Dehaze | Trained networks in VEGAS | Not as VEGAS does it without a model and its license. Classical stand-ins (a smoothing, a sharpening, the dark-channel dehaze) could be built under plain names |

## Performance

Software WebGL (llvmpipe) on two cores: figures for comparing versions, **not** for a real GPU. `measure_v026.py --old=<0.2.5>` and `measure_v022.py` (Flippy), same machine, same afternoon.

**0.2.5's gains hold.** Redraw of a 1080p frame in ms, Full quality, 0.2.5 → 0.2.6: no effect 72 → 78; Gaussian Blur 226 → 230; Glow 468 → 482; Deform 209 → 201; Picture in Picture 190 → 180; Newsprint 793 → 791; Starburst 1,892 → 1,843; Light Rays 727 → 717; Soft Contrast 360 → 343; Height Map 2,079 → 2,026. First sound after a deep seek: 445 → 427 ms (means of three).

**Flippy, 0.2.5 → 0.2.6:** import 320 → 297 ms; drawing a frame 24.6 → 24.5 ms (median, small preview); seeking 61 → 62 ms; 1,455 events moved in 7 → 5 ms; memory 12.0 → 13.5 MB; rendering 3 s at 1080p 44.7 → 48.6 s; first mix of the densest 10 s 345 → 426 ms, repeated mixes alike (11–30 ms).

**New and corrected effects,** redraw in ms at the preview's Auto size / Full (no effect: 16 / 78):

| Cost | Effects |
|---|---|
| Close to none (20–50 / 124–265) | Levels, Color Corrector, Sharpen, Film Effects, TV Simulator, Color Balance, White Balance, Saturation Adjust, LUT Filter, LAB Adjust, Black Restore, Broadcast Colors, Looks, Swirl, Pinch/Punch, Spherize, Gradient Map, Wave, Bump Map, Cookie Cutter, Border, Lens Flare, Quick Blur, Offset and Wrap, Lens Correction, Tiny Planet, Add Noise, Film Grain, Mask Generator, Timecode, Mesh Warp, Bézier Masking, Color Match, Color Grading |
| Medium (65–190 / 280–1,200) | Chroma Keyer, Flicker Control, Black Bar Fill, Fill Light, Min and Max, Unsharp Mask, Newsprint, Layer Dimensionality, Rays |
| Dear (600–2,500 / 3,600–14,800) | Glint, Denoise, Defocus, Median (preset 50%) |

The dear ones read dozens to hundreds of places per pixel. A GPU does that in parallel; how well an RTX 4070 does is for the check below. Until then: preview them at Auto or Draft. The dearest audio effects take 20–43 ms per second of sound (Audio Restoration, Chorus/Flanger, Studio Reverb), the others 0.6–9 ms. The app's scripts are 1.81 MB (1.50 MB in 0.2.5).

**Owner-side check (Dell G16 7630, RTX 4070 Laptop), about ten minutes:**

1. Windows Settings › Display › Graphics: Chrome on *High performance*; plugged in. `chrome://gpu` should name the RTX 4070.
2. `npm ci && npm run build && npm run preview`, then open the printed address.
3. Open Flippy with its media, preview quality Full. Note the frame rate the preview shows while playing 0:20–0:30, with 0.2.5 and with 0.2.6.
4. On one 1080p clip, add in turn Median (preset 50%), Defocus, Denoise, Glint, Newsprint: note the shown rate for each.
5. Render the first 10 s to MP4 and note the time.
6. If Python and Playwright are at hand: `SANDBOX_GPU=1 python3 tests/e2e/measure_v026.py` does step 4 for every effect and writes `tests/e2e/out/measure_v026.json` with the GPU's name.

## Decisions made without the owner's guidance

1. **Projects older than VEGAS Pro 18 import at video levels** (measured on Flippy). It shows only where an effect, fade or compositing mode works on brightness; Project Properties › Video turns it off.
2. **Re-evaluate may now correct, not only add,** because the specification asked for recovery. Every part is listed with its count and can be unticked; one undo step; effects the user changed since the import stay as they are.
3. **Ten more effects were corrected than the specification named** (Swirl to Unsharp Mask in the table), because VEGAS's render showed them far off. Old kinds stay for saved projects.
4. **Velocity is edited in the Event FX window** (a row of keyframes and its curve), not yet as a line on the event itself.
5. **The output chosen last in Render As is remembered** between projects, as VEGAS's templates are; the dialog shows its size before rendering.
6. **Cheaper versions where the exact one is too slow in a browser:** Denoise looks at 49 places (VEGAS 441); Defocus takes 256 readings; Median is exact up to 15 pixels; Flicker Control averages at most 8 frames and works on events only.
7. **Film Effects' particles are SandBox's own drawing:** the native records give their amounts, not their look. Timecode uses the computer's Arial Bold or the nearest font.
8. **LUTs live in the project file** (a 65³ table adds about 1 MB), so a project never depends on a path.

## For the owner

- **To decide: should SandBox stop a chain at an effect it does not have,** as your VEGAS did with Flippy's two missing plug-ins? It would match that render and lose effects the project asks for. I left them drawn.
- **Please look at** Flippy and New MAD VEG 3 Remake beside VEGAS's renders, above all Newsprint and the drums with Pitch Shift.
- **To recover a project imported by 0.2.5:** open it, File › Re-evaluate Native Compatibility, choose its `.veg` for the timing parts, Apply.
- **Owner-side performance check (Dell G16 / RTX 4070):** the steps under "Performance".
- **What would settle most next:** a VEGAS render of CoolVEGReplace and of X Goes Crazy with `fredcrazy.mp4`; a small project with one of each of the new effects; one with a region, a Master FX and an automated Track FX.

## Not verified / open

- **No figure from real graphics hardware.**
- **The 25 + 5 new video effects and 31 audio effects have not been compared with VEGAS's output.** They follow BananaV's measurements of VEGAS and are checked against their own reference math. Their native records are read by BananaV's layouts; no project here has one.
- How VEGAS moves between two Color Curves with different points; where VEGAS shows a picture that starts part of a frame late; video levels on stills.
- `check_v015.py` was not run: the 0.1.4 revision it compares with (`7ac443f`) is not in the repository's history.
- The inventory script's version 2 has still not run inside VEGAS.

## Inventory for 0.2.7 (prioritized)

1. **Transitions.** VEGAS's remaining ones; 6 exist. BananaV has many; each needs its license checked (its GL Transitions come from elsewhere).
2. **Generators.** Noise Texture and the rest of Titles & Text first; 6 exist. Both draw in one pass.
3. **Reference renders** to settle what is inferred: the three under "For the owner".
4. **Real-hardware performance** (RTX 4070), then the effects it points at.
5. **Workflows:** the velocity line on the event itself, regions as regions, window layouts, 3D Track Motion, busses.
6. **Specialized effects:** Scene Rotation, Stitching and Smart Zoom (ready), then motion analysis for Video Stabilization, then optical flow.
7. **Rendering:** MP3 (needs the approval of `@mediabunny/mp3-encoder`), more bit depths for WAV, a render queue.
8. **Native mappings still open:** Displacement Map as Track FX, Master FX and automation, project tempo, NewBlue (only as SandBox's own effects, if wanted).
9. **Before any public launch: the final logo** (see [roadmap.md](roadmap.md)).

---

# Record of 0.2.5 (kept for reference)

Updated: 2026-12-17, at the end of the Prototype 0.2.5 session ("Legacy FX Compatibility Recovery & Modern VEGAS Editing Expansion").

## Where things stand

- **Version:** 0.2.5 (`package.json`, About dialog, `.sbx` files record `SandBox 0.2.5`).
- **Base:** 0.2.4 (`530d8ed`), continued in place (same architecture). The work is one commit after `530d8ed` in the agent's clone (history in `sandbox-history-0.2.5.bundle`); the stage commits were combined so that arithmetic replaced before delivery (see "For the owner") is not in the history. **Nothing was pushed, merged, published or released.** The owner's `.veg` projects, research video, picture and VEGAS inventory stay private, in the git-ignored `tests/e2e/media/`; only facts from them are in [veg-format.md](veg-format.md).
- **Project format 11.** 0.2.5 opens formats 1–10 with their meaning and saves format 11, which 0.2.4 refuses with its "newer SandBox" message. Opening an older project changes nothing; Re-evaluate offers what 0.2.5 can now apply. Native `.veg` files are only read; no native script or plug-in binary is ever run.
- **Dependencies:** unchanged. **No third-party code copied or translated.** BananaV (`b90f413…`) was consulted for *facts* only; the new uses are listed in `THIRD_PARTY_NOTICES.md` and **await the owner's confirmation**.

## What 0.2.5 changed

| Area | 0.2.4 | 0.2.5 |
|---|---|---|
| Legacy Deform | Kept, not drawn (value order unknown) | **Layout established** by the owner's controlled project; 687 corpus records drawn and animated from their keyframes; drawn as VEGAS Pro 18 drew the settings the reference has (see below) |
| Other legacy effects | Kept, not drawn | Swirl, Gradient Map, Light Rays, Soft Contrast, Threshold, Wave, TV Simulator (animated), Pinch/Punch, Film Effects (partial: particles not drawn) and Newsprint read (**inferred**) |
| OFX | — | **Picture in Picture**, Starburst (all its controls), Solid Color with the generator's own picture size; ten further effects mapped only when every stored parameter is a known control |
| Native keyframes | The legacy reader had its own, wrong, order of curve numbers | One enumeration for Pan/Crop, masks, Track Motion and effects; a single OFX key wins over the ordinary value |
| Master Bus from `.veg` | Not read | **Faders read** (New MAD VEG 3 Remake: −2.0 dB both, missed by every earlier version); mute read (inferred) |
| Video FX | 30 | **+12**: Picture in Picture, Newsprint, Crop, Levels, Brightness and Contrast, Color Corrector, Chroma Keyer, Channel Blend, Black and White, Chroma Blur, Sharpen, Radial Blur. **5 corrected** as new kinds (Deform, Starburst, Light Rays, TV Simulator, Soft Contrast); older projects keep the old drawing until **Use the current version** is chosen |
| Picture in Picture | — | Dragged, sized, turned and bent **on the preview**, in every mode; one undo step, Esc restores; never in a snapshot or render |
| Audio FX | 16 | **+4**: Amplitude Modulation, Simple Delay, Parametric EQ (linear phase, with its response drawn), Gapper/Snipper. The four-band EQ is now called 4-Band EQ |
| Tempo sync | — | Chorus, Amplitude Modulation and Simple Delay follow the project's tempo (note × multiplier) |
| Meters | Master only | **Peak meters on every audio track** (View › Audio Track Meters), with hold and overload |
| Compatibility report | Findings | **Processing summary**: each effect, generator and compositor counted once as mapped and processed, inferred, partial, kept or unreadable; unused media with native data listed |
| Cost | — | Wide blurs at a reduced size, Reverb in blocks, deep seeks with long Master FX about five times faster to the first block |
| Format | 10 | 11 |

**Defects of earlier versions found and fixed** (each has a check): Glow and Unsharp Mask before Pan/Crop cut the picture off when the source's size differs from the project's (0.2.4); an effect's history was taken at keyframes only, so two settings moving against each other between them could be cut short (0.2.4); the legacy effects' curve table (no corpus import was affected).

**Found by the checks while building 0.2.5:** the render dialog no longer said that Film Effects' particles are missing once the effect itself was carried (it does again); with 42 effects the Add menu ran off the top of a normal window (menus now stay inside, scroll, and lie above notices); the side handles of Picture in Picture's Fixed Parallelogram never appeared, because the handles used another name for the mode; a unit test now holds the two together.

## Deform: what is established and what is not

- **Layout and precedence:** [veg-format.md](veg-format.md), "Research notes (0.2.5)". The 112-byte record, its conversion, the keyframe-over-settings rule and the meaning of the four uninitialised bytes are measured.
- **Drawing.** SandBox's own frames (through the GPU, `check_v025.py` part A) against the owner's VEGAS Pro 18 render of the same project and picture, luma PSNR in dB. The render is H.264, so its own noise is the ceiling:

| Event | What the reference has | 0.2.5 | 0.2.2's Deform |
|---|---|---|---|
| 1–6 | No shape (the picture unchanged) | 48.8, 54.0, 41.3, 52.4, 53.0, 49.1 | same |
| 7–19 | One shear, squeeze or curve control each, or a pair | 51.2, 52.3, 51.4, 50.1, 48.3, 49.5, 50.2, 49.3, 45.0, 50.3, 56.6, 57.3, 49.8 | 28.9–41.1 |
| 20 | Amount animated −1 → +1 with no shape | 52–53 (unchanged throughout) | same |

- **Not shown by the reference, so not claimed:** a visible background colour, a negative Amount with a shape, several kinds of control at once, Center image off with a squeeze or shear or on with a curve, and a shape that moves. The colour order blue, green, red, alpha is inferred for blue. The app's animated Deform is checked only against itself (typed values, reopening, render equals preview).
- **In the corpus:** THE EPICNESS OF FLIPPY has 672 events and the Video Output of a kind the reference has, and 13 events that combine controls or go negative (reported inferred); X Goes Crazy one, on a track.

## Verified here (Linux VM, headless Chrome with software WebGL)

Every result below was produced in this session. The WebGL renderer Chrome reports is **ANGLE on Mesa's llvmpipe**: software, no GPU.

| Check | Result |
|---|---|
| `npm run check`, `npm run build` | clean |
| `npm test` | **428 of 428, none skipped** (0.2.4's tests kept; 0.2.5 adds native layouts and mappings, the new Video and Audio FX, track meters; random edits now include every new kind, and 300 random projects pass) |
| `check_effects.py`: GPU against the CPU reference, every effect and the reduced blurs against full size | all rows pass |
| `check_v025.py`, workflows A–H through the interface | **93 of 93** |
| `check_v024`, `check_v023`, `check_v022`, `check_v021`, `check_v020` | 87/87, 51/51, 86/86, 47/47, 62/62 |
| `check_v013`, `check_v012`, `check_pancrop` | 46/46, 68/68, 47/47 |
| `check_v014`, `check_owner_project`, `check_lifecycle` | 67/69, 15/17, 15/16: the misses need the real `fredcrazy.mp4` (next paragraph) |
| `check_v015` with the 0.2.4 build as the older one | a project made by 0.2.4 gives the same preview frames in 0.2.5 (40 of 40); 0.2.4 refuses format 11. One line expects a 0.1.4 file and does not apply |
| `check_export`, `check_integrity`, `check_features`, `check_rotation`, `check_sync_scale`, `check_timeline`, `monkey.py 3` | pass |

**A stand-in clip.** `fredcrazy.mp4` was not available here. The suites that use it ran with the owner's real `.sbx` projects and a **synthetic clip of the same size, rate and nearly the same length**, put into local copies. So opening, editing, relinking, saving and rendering those projects are checked, but **not** that their renders match the owner's older ones; that needs the real clip. `check_format1` and `check_legacy` were not run: they compare with the 0.1.x builds.

### The owner's `.veg` projects, compared with the 0.2.4 reports

Findings counted per status (occurrences), 0.2.4 → 0.2.5. No event was skipped in any project. The full reports are delivered next to the older ones (`… REPORT 0.2.5.txt` and `.json`).

| Project | Tracks, events | Implemented | Inferred | Partial | Preserved | Unsupported |
|---|---|---|---|---|---|---|
| THE EPICNESS OF FLIPPY (VEGAS 11.1) | 7, 1,455 | 2,936 → **3,609** | 151 → 260 | 264 → 264 | 858 → **78** | — |
| X Goes Crazy (11.1) | 2, 628 | 631 → **632** | 78 → 98 | 0 → 1 | 23 → **2** | — |
| CoolVEGReplace (12) | 7, 774 | 528 → **529** | 3 → 7 | 3 → 3 | 10 → **8** | — |
| scan (VEGAS 8) | 24, 7,943 | 14,232 → 14,232 | 500 → 500 | 1 → 1 | 3 → 15 | — |
| **New MAD VEG 3 Remake** (Pro 15; its own baseline) | 4, 198 | 228 → **292** | 6 → 10 | — | 71 → **6** | 1 → 1 |

scan's preserved count grows because 0.2.5 says that twelve media entries no event uses were left out; nothing it carried before is lost.

Processing summary, each effect, generator and custom compositor once:

| Project | All | Mapped and processed | Inferred | Partial | Kept | Unreadable |
|---|---|---|---|---|---|---|
| THE EPICNESS OF FLIPPY | 3,198 | 2,601 | 258 | 264 | 75 | 0 |
| X Goes Crazy | 437 | 340 | 96 | 1 | 0 | 0 |
| CoolVEGReplace | 31 | 19 | 6 | 3 | 3 | 0 |
| scan | 253 | 28 | 224 | 1 | 0 | 0 |
| New MAD VEG 3 Remake | 234 | 230 | 4 | 0 | 0 | 0 |

"Mapped and processed" means that SandBox reads the settings from established fields and processes them. It does not mean that the result was compared with VEGAS: only Deform's was.

- **THE EPICNESS OF FLIPPY, newly mapped:** 686 Deform, 21 Newsprint, 18 Swirl, 14 Light Rays, 13 Soft Contrast, 12 Gradient Map, 12 Threshold, 3 Wave, 1 TV Simulator. **Partial:** 264 Pitch Shifts with Preserve duration. **Kept:** 66 NewBlue effects and 9 of two unidentified classes.
- **X Goes Crazy:** every video effect is carried; Film Effects is the partial one.
- **CoolVEGReplace:** Starburst, Swirl and the two Waves newly drawn. Kept: the legacy Displacement Map in a Track FX chain, a NewBlue Wiggle and the unidentified `4F0EAA90`.
- **New MAD VEG 3 Remake:** 64 Picture in Pictures (32 at the left, 32 at the right), 3 animated TV Simulators (7 keys), 99 groups, the Master Bus at −2.0 dB. Its Solid Color (4096 × 2304) and Text are only in the media list; no event shows them. Unsupported: one event envelope (kind 202).

### Research outcomes

- **Pitch Shift with Preserve duration (267):** not replaced. Flippy's 264 all use VEGAS's mode "Drums (tiny echo)" on events of one frame in the median (33 ms), −11 to +12 semitones; such a sound is shorter than any stretch window, so what is heard there is the onset's handling, which only a VEGAS render can show. SandBox keeps the stored mode and uses its existing stretch (Signalsmith). Reported partial.
- **Master Bus:** faders and mute located (above). No project has Master FX or master automation; known plug-in classes in the bus record would be reported.
- **Regions:** no project has one. They import as markers at their start; the length is kept and reported.
- **Displacement Map in a Track FX chain:** stays where it is, kept. Moving it into compositing would change what the project says.
- **Unidentified `2246E033` (8), `8EFD2490` (1), `4F0EAA90` (1):** still unidentified. The first two begin with the number 100; no NewBlue record here does.
- **NewBlue (66 in Flippy, 1 in CoolVEGReplace):** kept with their records, named, never approximated.
- **Newsprint Type:** 0 is read as Monochrome because VEGAS Pro 18 reports the same project so (inferred); other numbers are drawn as Monochrome and reported partial.

### Performance

Measured with `tests/e2e/measure_v025.py --old=<0.2.4 build>` on this VM, two rounds with nothing else running (two cores, **software WebGL**: ANGLE on Mesa llvmpipe; **no GPU, so these are not RTX 4070 figures**). A paused redraw is the wall clock from the request to the end of a read-back (median of 10; a 1280 × 720 clip in a 1920 × 1080 project). Both rounds are given.

| Redraw, ms | Auto, 0.2.4 | Auto, 0.2.5 | Full, 0.2.4 | Full, 0.2.5 |
|---|---|---|---|---|
| No effect | 18, 16 | 17, 19 | 94, 97 | 92, 97 |
| Gaussian Blur, range 0.12 | 714, 677 | **72, 78** | 9,993, 9,766 | **297, 344** |
| Glow | 189, 180 | 172, 183 | 1,988, 2,139 | **644, 685** |
| Unsharp Mask | 95, 108 | 99, 116 | 751, 761 | 750, 732 |
| Height Map (compositor) | 581, 572 | 516, 578 | 4,268, 4,538 | **3,623, 3,599** |

- **New effects, Auto / Full:** Crop, Levels, Brightness and Contrast, Color Corrector, Channel Blend, Black and White, TV Simulator, Picture in Picture, Deform and Sharpen 26–59 / 166–273 ms; Chroma Blur about 90 / 550, Newsprint 135 / 1,130, Soft Contrast 132 / 507, Chroma Keyer (with its mask blurred) 136 / 504, Radial Blur 153 / 805, Light Rays 191 / 1,076, **Starburst 347 / 2,450**: dearer than the old Starburst (228 / 1,337).
- **First sound after a seek** 15 s into a project whose Master FX remember 34 s (ExpressFX Delay and a 5 s Reverb): 3.5–3.7 s → **0.61–0.66 s**; to 90 s: 2.1–2.2 s → 1.3–1.5 s. (Single runs vary; others here gave 1.5–3.6 s before and 0.55–0.66 s after.) Playing the same place again takes 0.12–0.22 s in both. In Node the mixer alone needs 1,189 → 222 ms for the first block, with samples bit-identical to 0.2.4's.
- **Reverb** 11–14 → 9 ms for a second of sound (identical samples). **Track meters** on 24 tracks: 1.82 → 2.12 ms per 42.7 ms block. Per second of sound: Simple Delay 1.2, Amplitude Modulation 5.0, Parametric EQ at High 5.4 ms.
- **Accuracy of the cheaper blurs:** within 0.1 of an 8-bit level of the exact kernel; the full-size shader was up to 2.9 levels off at the widest reach.

**Owner-side check (Dell G16 / RTX 4070).** In the project folder, with Node, Python with Playwright, and Chrome installed:

1. `npm run build`, then put `tests/e2e/make_media.sh`'s clips in `tests/e2e/media/` (Git Bash runs the script; it needs ffmpeg).
2. In PowerShell: `$env:CHROME = "C:\Program Files\Google\Chrome\Application\chrome.exe"; $env:SANDBOX_GPU = "1"; python tests/e2e/measure_v025.py`. A Chrome window opens; leave it in front.
3. Check that `renderer` in `tests/e2e/out/measure_v025.json` names the RTX 4070 (if it names the Intel graphics, set Chrome to *High performance* in Windows' Graphics settings and repeat), and send that file.
4. By hand, at Full on a 1080p clip, played: Starburst, Glow, Newsprint and a Height Map (the preview's status bar shows the update rate); then THE EPICNESS OF FLIPPY from its start.

## Decisions made without the owner's guidance

1. **Corrected effects are new kinds.** Deform, Starburst, Light Rays, TV Simulator and Soft Contrast draw differently now; saved projects keep the old drawing, and **Use the current version** converts one effect when the user asks. Nothing converts on opening or in Re-evaluate.
2. **"Parametric EQ" is now VEGAS's one-band filter**; the four-band EQ of 0.1.5 is shown as **4-Band EQ** (stored id and sound unchanged).
3. **Deform's background** of 0, 0, 0, 0 is transparent: what is below shows through. All 686 records of Flippy store it.
4. **OFX effects that no project here shows** are mapped only if every stored parameter name is one of their controls; otherwise the record is kept.
5. **Tempo sync uses SandBox's project tempo**: where VEGAS stores its own is not established (reported inferred).
6. **Parametric EQ is linear phase** and reads ahead; a region render is unchanged by it.
7. **Wide blurs are drawn at a reduced size from a sigma of 8 pixels**; the rendering quality Best keeps the full size up to the reach where the full-size shader itself becomes less exact.
8. **Height Map keeps its exact, expensive smoothing**: the cheaper method moved pixels by up to several pixels.
9. **Track meters are on by default** and can be hidden in the View menu.
10. **Levels, Color Corrector, Sharpen, Chroma Keyer and TV Simulator use SandBox's own arithmetic**, not the VEGAS curves BananaV measured (see "For the owner").
11. **Solid Color keeps its own size** from the file (4096 × 2304 in a 1280 × 720 project), so its Pan/Crop numbers mean what they mean in VEGAS.

## For the owner

- **To confirm:** 0.2.5's new uses of BananaV's *facts* (no code). Audio: the settings layouts, ranges, defaults and presets of Amplitude Modulation, Simple Delay, Parametric EQ and Gapper/Snipper; the notes of tempo sync and where the records hold them; the Master Bus's mute word. Video: the names, ranges, defaults and presets of the new and corrected Video FX and a few units (Newsprint's cell, Offset in 8-bit steps, Crop without smoothing). All are listed in `THIRD_PARTY_NOTICES.md`; each can be taken out on its own.
- **To decide: may SandBox use the VEGAS curves BananaV measured?** It has fitted VEGAS's exact gamma in Levels and Color Corrector, its tone wheels, Sharpen's weights, Chroma Keyer's distance and TV Simulator's tearing. An early version of these five effects here followed them, some too closely to BananaV's source; that was found in the final review and **replaced by SandBox's own arithmetic before anything was delivered**. With your approval they could be used (both projects are GPL-3.0-or-later) and these five would come closer to VEGAS. Without it they stay as they are: the same controls, another response.
- **Please look at** Flippy's deformed events next to VEGAS's render, above all the 13 that combine controls, and New MAD VEG 3 Remake's level (it now plays 2 dB lower, as the file says).
- **What would settle most next:** the samples in `tools/vegas/README.md`, first a Deform with a visible blue background and negative Amount, then one still of Flippy per legacy effect.
- **Owner-side performance check (Dell G16 / RTX 4070):** see "Performance" above.

## Not verified / open

- **Nothing but Deform was compared with VEGAS's output**, and Deform only on the settings listed above.
- **No figure from real graphics hardware.**
- **Not tested here for want of media:** that the owner's older `.sbx` projects still render like their renders (needs the real `fredcrazy.mp4`; they were run with a stand-in).
- The inventory script's version 2 has still not run inside VEGAS.
- Kept, not processed: event envelopes, NewBlue's effects, the unidentified classes, the legacy compositors, Film Effects' particles, native Master FX and automation.

## Inventory for 0.2.6 (prioritized)

1. **Compare with VEGAS renders** the inferred legacy effects, by use: Swirl 24, Newsprint 21, Gradient Map 18, Light Rays 14, Soft Contrast 13, Threshold 13, Wave 8, TV Simulator 6; then Picture in Picture, the audio effects and Flippy's Difference tracks.
2. **The rest of Deform:** visible background, negative Amount, combined controls, moving shapes (13 events of Flippy depend on it).
3. **Pitch Shift with Preserve duration** (267), from a VEGAS WAV of a few of Flippy's drum events.
4. **Event envelopes** (one in New MAD VEG 3 Remake, kind 202), then regions as regions.
5. **The RTX 4070 figures**, then Height Map and the other items they point at.
6. **Master FX, master automation and the project tempo** from `.veg` files, once a sample has them.
7. Carried forward unchanged: full 3D Track Motion, busses and a mixing console, window layouts, MP3/AVI/WMV renders, NewBlue's effects, writing `.veg`, scripting, the final design, the public launch.

---

# Record of 0.2.4 (kept for reference)

Updated: 2026-12-08, at the end of the Prototype 0.2.4 session ("Broad VEGAS Compatibility Expansion & Master Audio Processing").

## Where things stand

- **Version:** 0.2.4 (`package.json`, About dialog, `.sbx` files record `SandBox 0.2.4`).
- **Base:** 0.2.3 (`f58193d`), continued in place (same architecture). The work is committed in the agent's clone as stage commits after `f58193d` (history in `sandbox-history-0.2.4.bundle`) and delivered as files into the owner's working folder. **Nothing was pushed, merged, published or released.** The owner's `.veg` projects, media and VEGAS inventory stay private: the projects and media in the git-ignored `tests/e2e/media/`, the inventory JSON nowhere in the repository (only its facts, in [veg-format.md](veg-format.md)).
- **Project format 10.** 0.2.4 opens formats 1–9 with their meaning and saves format 10 (Master Bus, custom compositors, the new effects and generator), which 0.2.3 refuses with its "newer SandBox" message. Opening an older project changes nothing; Re-evaluate offers what 0.2.4 can now apply. Native `.veg` files are only read; no native script or plug-in binary is ever run.
- **Dependencies:** unchanged; no new or upgraded dependency. **No third-party code copied or translated.** BananaV (`b90f413…`) was consulted for *facts* only. **The owner approved (2026-12-08)** every 0.2.4 use of those facts (DirectX audio plug-ins' settings layouts, legacy video plug-in controls, compositor facts) and the open 0.2.3 request (mask facts, VegTips names). The owner's VEGAS Pro 18 inventory was used as host evidence (identities, OFX parameter names and choice orders, compositing modes, occurrence counts) and is not distributed.

## What 0.2.4 changed

| Area | 0.2.3 | 0.2.4 |
|---|---|---|
| Timeline zoom toolbar | The View field absorbed the free space and pushed its unit against the row buttons | Fixed-width field with its unit beside it, at most five characters; row-height controls as icon buttons of one size |
| Preview accounting | One dropped-frames count estimated from gaps between shown frames | Only drawn, current pictures count as presented; superseded, failed, repeated and skipped frames (exact frame indices), seeks and loop wraps counted separately; a **measured update rate** |
| Master Bus | Track sum straight into the safety soft clipper | **Stereo Master Bus** (View › Master Bus, docked beside the preview): L/R faders, linked or not, −∞ to +12 dB, typed dB, unity reset; mute; **Master FX** with chain bypass; faders Pre or Post FX; master **volume automation**; **sample-peak meters** of what is heard (hold, overload lamp, safety-stage lamp). A neutral bus renders bit-identically to 0.2.3 |
| Monitoring | Metronome | **Mono** and **Dim** (−20 dB) for listening only, the metronome after them; renders never contain them (byte-identical WAVs) |
| Effects with memory | Track chains in 4 s segments with a fixed 1 s pre-roll; nothing after the last event | Each effect **declares its history** (to −96 dB, at most 60 s); pre-roll of at least the chain's history in track, master and event segments; **tails continue after the last event** on tracks and the master; a region render equals the same samples of the full render (0 LSB); oscillators anchored to project or event time |
| Audio FX | 9 | **+7**: Reverb, Smooth/Enhance, Chorus, Vibrato (event only), ExpressFX Delay, ExpressFX Chorus, ExpressFX Flange/Wah-Wah, with VEGAS's controls, factory presets and SandBox's own DSP |
| Video FX | 11 | **+19**: Swirl, Gradient Map, Light Rays, Soft Contrast, Threshold, Wave, Cookie Cutter, Radial Pixelate, TV Simulator, Pinch/Punch, Unsharp Mask, Pixelate, Glow, Film Effects, Color Corrector (Secondary), Sepia, Starburst, Lens Flare, Border; CPU reference and one GPU shader; noise deterministic per frame |
| Generators | 5 | **Test Pattern** (SMPTE NTSC/PAL, colour bars, porches, ramp, gradient) |
| Compositing | 15 built-in modes; Custom kept and reported | **Custom compositing**: Displacement Map, Height Map, Bump Map as the track's compositing mode (map = the track, source = what is below or the group), Flip, Level, bypass, keyframes, presets; Compositors tab; compositing menu with hover preview |
| Video Preview | Picture only | **Status bar** (project size and rate, frame, preview size and quality, display size, update rate) and **toolbar** (Project Properties, before/after Video Output FX split, grid, safe areas, full screen); preview-only, persisted as preferences, never rendered |
| Native import | — | Flippy's custom compositor class composites as **Difference** (VEGAS Pro 18 reports it so); nine OFX effects, the legacy Border, seven DirectX audio plug-ins and Test Pattern number 5 mapped; only VEGAS's own OFX vendors accepted; host-confirmed names; Newsprint identified (inferred); project-level audio records reported as Master Audio FX; Re-evaluate offers the new mappings to older imports |
| Research tools | Inventory script version 1 | Version 2: occurrence places, numeric vectors and colours, keyframe counts, bus tracks, more compositor root names |
| Format | 9 | 10 |

**Defects found and fixed during verification** (each has a check): adding the first point to an empty master volume envelope crashed the automation dialog (`addEnvelopePoint` now handles an empty envelope); the preview's Display size cell did not follow panel resizes; a draw in flight across a statistics reset was counted after it (presented could exceed requested). Older browser checks were updated only for intended changes: format 10, Flippy's Difference tracks, recovery from a 0.2.2-era file, and exact "Keep" button names (the Master panel's titles also mention keeping).

## Verified here (Linux VM, headless Chrome with software WebGL)

Every result below was produced in this session on the final code (2026-12-08), not carried over. The WebGL renderer Chrome reports is **ANGLE on Mesa's llvmpipe**: software, no GPU.

- `npm run check` and `npm run build` pass. **`npm test`: 382 tests pass** (new: `audiofx024` 9, `master024` 9, `compositors024` 13, `compositor024` 6, `native024` 7, `testpattern024` 7; extended: `recover`, `research023`, `maskRecover`, `fuzz`). **The random-edit fuzz passes 300 seeds** (`FUZZ_SEEDS=300`), now with the Master Bus, Master FX, custom compositors and the new video and audio effects mixed into the edits (every state saves and reopens exactly).
- **`check_v024.py`: 87/87** through the real interface (see AGENTS.md): the Master Bus panel, typed and linked faders, Master FX, Pre/Post FX, real meters and the overload lamp, automation, bypass, mute, save and reopen, WAVs read back with Python (**A**); ExpressFX Delay and Reverb on an impulse: echoes at the delay, a decaying tail, a region render equal to the full render sample for sample, a changed delay moving the echo, tails continuing past the event on the track and the master, Event FX tails ending with the event (**B**); Mono, Dim and the metronome change what plays, never the render (byte-identical WAVs) (**C**); the preview's status bar, statistics, rapid seeks, guides, comparison, full screen, preferences over a reload, renders without guides (**D**); each of the 19 Video FX from the organizer changes the picture, three in depth (typed parameter, factory and user preset, animation, bypass, order, reopen, an MP4 frame decoded by ffmpeg) (**E**); each of the 7 Audio FX processes a controlled input, Track and Master scopes, order, reopen (**F**); Test Pattern and the three compositors from the menus, animation, reopen and an MP4 frame (**G**); THE EPICNESS OF FLIPPY: 7 tracks, 1,455 events, four Difference tracks at their levels, the new mappings, Deform and Newsprint kept and reported, playback, a short render, reopen (**H**); a CoolVEGReplace import as 0.2.3 saved it: opened unchanged, Re-evaluate previewed, Cancel, one undo step, no duplicates on a second run, the user's change kept (**I**).
- **GPU vs CPU references** (`check_effects.py`): **all 149 rows pass**, including 40 rows for the nineteen video effects, Test Pattern rows and **10 custom-compositor rows** (a parent group among them). Largest difference 8.9 levels of 255 in one Height Map row (sparse pixels where the map's slope changes sign; tolerance 10 documented), 7.0 in a Secondary Color Corrector selection view, all others ≤ 5; mean differences ≤ 0.5.
- **Older suites, final build:** `check_v023` 51/51, `check_v022` 84/84, `check_v021` 45/45, `check_v020` 52/52, `check_export` 12, `check_integrity` 19, `check_features` (all 11 checks true) and `check_timeline` (all 12 true), `check_rotation` (within 8.4 levels of ffmpeg's autorotation), `check_sync_scale` (A/V offset 0.0 ms). **With the owner's own projects** (`test 0.1.2.sbx`, `test 0.1.3.sbx` and their renders in the git-ignored media folder): `check_pancrop` 47, `check_lifecycle` 16 (12 reopen-and-relink cycles: JS heap 10.6 → 10.8 MB), `check_owner_project` 17, `check_v012` 68, `check_v013` 46, on the final code before the version-string change; no failures.
- **0.2.3 → 0.2.4 parity** (`check_v015.py` with a 0.2.3 build made from `f58193d`): a project made and saved by that build opens unchanged in 0.2.4, shows **all 40 preview frames identical**, saves as format 10 and reopens to itself; part B passes. (Its first check fails as expected: it expects the 0.1.4-era format.) **The 0.2.3 build refuses the format 10 file** with "This project was saved by a newer SandBox (format 10); this version reads formats up to 9." and leaves its open project unchanged.
- **Renders read back independently**: WAVs with Python's `wave` module and MP4 frames with ffmpeg in `check_v024`; renders in `check_v013`, `check_v022` and `check_v023`.
- **The inventory script version 2** compiled with Mono `mcs -langversion:5` together with stand-in classes and produced the expected JSON (outside VEGAS only).

### The owner's `.veg` projects, compared with the 0.2.3 reports

Findings counted per status (instances), 0.2.3 → 0.2.4; the full 0.2.4 reports are delivered next to the 0.2.3 ones (`… REPORT 0.2.4.txt` and `.json`).

| Project | Tracks, events | Implemented | Inferred | Partial | Preserved | Unsupported |
|---|---|---|---|---|---|---|
| THE EPICNESS OF FLIPPY (VEGAS 11.1) | 7, 1,455 | 2,915 → **2,936** | 143 → 151 | 270 → **264** | 875 → **858** | 4 → **0** |
| X Goes Crazy (11.1) | 2, 628 | 618 → **631** | 67 → 78 | 1 → **0** | 36 → **23** | — |
| CoolVEGReplace (12) | 7, 774 | 524 → **528** | 2 → 3 | 5 → **3** | 14 → **10** | 1 → **0** |
| scan (VEGAS 8) | 24, 7,943 | 14,225 → **14,232** | 500 → 500 | 1 → 1 | 10 → **3** | — |

- **THE EPICNESS OF FLIPPY:** its 4 Custom-compositor tracks composite as **Difference** at their levels (was Source Alpha, "unsupported"); Cookie Cutter (4), Unsharp Mask (2), Lens Flare and the legacy Border are applied (inferred where their units are SandBox's scale, said per mapping); every audio plug-in is processed (ExpressFX Delay, Vibrato, Chorus), so no Event FX chain is partly skipped any more. Still kept, not rendered: 685 legacy Deform, 21 Newsprint (now named, identity inferred), 18 Swirl, 14 Light Rays, 13 Soft Contrast, 12 Threshold, 12 Gradient Map and the NewBlue classes (their settings layouts are unknown; SandBox's own Swirl, Threshold etc. are not applied with guessed settings). Its 7 masks stay applied.
- **X Goes Crazy:** Radial Pixelate (5), Cookie Cutter (2), Pixelate, Glow, Secondary Color Corrector and Sepia applied; Sony Chorus and ExpressFX Delay processed. Kept: legacy Gradient Map, Swirl, Wave, TV Simulator, Threshold.
- **CoolVEGReplace:** its Test Pattern media are generated as Gradient (stored number 5, inferred); Vibrato, ExpressFX Chorus and Flange/Wah-Wah processed. The legacy Displacement Map compositor found in a **Track FX** chain stays there, kept (its layout is not established).
- **scan:** Reverb and Smooth/Enhance on its audio tracks are processed.

### Research outcomes

- **Custom compositor `{C8C5F00A…}`:** resolved for SandBox's purposes. VEGAS Pro 18 reports these tracks' compositing mode as Difference; the class itself is not named in VEGAS's list. Applied as Difference at import and by Re-evaluate (Source Alpha tracks only, level kept, one undo step).
- **Newsprint `{F32240A5…}` (21, "Newspaper"):** identity **inferred** by correlation: VEGAS Pro 18 reports 21 OFX Newsprint instances in the same project, all on events, and its Dot size 0.254 is exactly the first record's leading float64; Invert (87 ↔ 87) and Border (1 ↔ 1) convert the same way. The Type field is not decoded. SandBox has no Newsprint effect yet: kept, not rendered (first item for 0.2.5).
- **Legacy Border `{7F6B9FB2…}`:** decoded (int type, float size and angle, four float colour components) and checked against VEGAS's report of the same instance (Beveled, 1, 240); mapped, colour order inferred.
- **Deform (legacy, 687):** unchanged; the order of its ten 16-bit values still needs controlled samples (none was available). **Modern OFX Deform:** not in the corpus or the inventory's project; not mapped.
- **Linear Blur (legacy, scan 214):** stays inferred; VEGAS's list does not include this class.
- **Test Pattern:** the generator's settings are one int32; CoolVEGReplace stores 5 with VEGAS's "Gradient" preset (not the preset's index). Only 5 is mapped.
- **DirectX audio layouts:** Reverb, Smooth/Enhance, Chorus, Vibrato and the three ExpressFX layouts follow BananaV's tables (facts only) and agree with the corpus's defaults and presets; every audio record of the four projects is now mapped.
- **Master Bus in `.veg`:** the bus chunks were located (a list with an output device and "Preview" and "Master" busses) but all four projects keep defaults, so no field can be identified; nothing is read (collection request).
- **Unidentified:** `2246E033` (8) and `8EFD2490` (1) do not appear in VEGAS Pro 18's list.

### Performance

Measured with `measure_v024.py` on this VM (headless Chrome, **software WebGL**: ANGLE on Mesa llvmpipe; no GPU; these are not RTX 4070 figures). Paused redraws are the wall-clock time from the redraw request to the end of a read-back of the picture (median of 10; a 1280 × 720 clip in a 1920 × 1080 project, each effect at its defaults).

- **Video FX:** at the preview's Auto size (782 × 440) no effect 19 ms; fifteen of the nineteen 27–53 ms; Unsharp Mask 94; Starburst 216, Glow 216 and Light Rays 223. At Full (1920 × 1080) no effect 93 ms; the same fifteen 181–260 ms; Unsharp Mask 733; Starburst 1,237; Light Rays 1,265; Glow 1,941. The many-sample effects (Glow's and Unsharp Mask's blurs, Light Rays' and Starburst's rays) are the ones that cost most in software GL. TV Simulator and Film Effects drawn twice at the same frame give identical pictures.
- **Compositors** (a second clip above as the map): Auto: Source Alpha 25 ms, Displacement Map 54, Bump Map 53, **Height Map 581**; Full: 107, 284, 328 and **3,893**. Height Map smooths its heights with a Gaussian whose reach grows with the frame (smoothness 14 at 1080p: about 130 taps a side, two passes in float targets); it is by far the most expensive item of 0.2.4 in software GL.
- **Test Pattern** at Full 1080p: 107 ms (about the cost of an empty redraw and read-back).
- **Audio:** WAV renders of 20 s with 40 events: 1.1 s with no effects (the first render, which also decodes the source), 2.1 s with Reverb (decay 4 s) on the master, 0.8 s with ExpressFX Delay and Reverb on each of the 40 events. **A seek 15 s into a project whose Master FX are an ExpressFX Delay with 0.8 decay and a 5 s Reverb took 4.2 s to the first audible block** (the chain's history is 33.7 s, so everything from the project's start to the seek point's segment is processed before the first block); later seeks into processed segments took 0.13 s. Long-feedback master and track chains therefore make the first playback after a seek slow here; renders are not affected in correctness.
- **Correction to 0.2.3's figures:** `measure_v023.py` timed paused redraws as the player's `lastRenderMs` (the CPU's submission of the WebGL calls) plus a read-back; the GPU's work could finish during the wait and be left out, so its "paused redraw" figures understate the cost. Both scripts now take the wall clock; 0.2.3's mask figures are not comparable with the ones above.

**Owner-side check (Dell G16 / RTX 4070):** `npm run build`; the four `.veg` files in `tests/e2e/media/veg/`, `fredcrazy.mp4` and `tests/e2e/make_media.sh`'s media in `tests/e2e/media/`; Python with Playwright; then `python tests/e2e/measure_v024.py` (writes `tests/e2e/out/measure_v024.json`). For GPU figures remove the software-WebGL flags in `harness.py`'s `launch` for that run. By hand: Height Map and Glow on a 1080p clip at Full, played; a long Delay and Reverb on the Master FX, then a seek and Play (how long until sound starts).

## Decisions made without the owner's guidance

1. **Flippy's custom compositor is Difference**, on the strength of VEGAS Pro 18's own report of those tracks; disclosed as "not compared with VEGAS renders". Re-evaluate changes only tracks still at Source Alpha.
2. **The Master Bus sits after the unclipped track sum and before the existing safety soft clipper**; the meters read the samples before and after the safety stage (two lamps). A neutral bus is bit-identical to 0.2.3.
3. **Mono, Dim (−20 dB) and the metronome are monitoring only**: never rendered; Mono and Dim are browser preferences, never stored in projects; the master's mute does not mute the metronome.
4. **Effect histories** are computed to −96 dB and capped at 60 s; segments crossfade over 20 ms; earlier effects declare 1 s. **Event FX tails end with their event** (the event's audio ends there); track and master tails continue after the last event.
5. **Vibrato is an event stage** (like Pitch Shift): on a native track or master chain it is kept and reported, not processed.
6. **The DSP of the seven audio effects and the formulas of the nineteen video effects are SandBox's own**, behind VEGAS's controls and ranges; where VEGAS's units are not established, native values are read on SandBox's scales and each mapping says so. Chorus's tempo sync is not implemented (reported).
7. **Noise in TV Simulator and Film Effects** comes from a hash of the pixel and the frame's time, identical on CPU and GPU, so a frame is always the same picture (renders are reproducible).
8. **Custom compositors:** the track's picture is the map and what is below (or the parent's group) is the source; at the top level the source starts from opaque black; a track with no event at a time leaves what is below unchanged; Level mixes the result with what is below; Flip swaps the two. Height Map's smoothing is a separable Gaussian with the variance of four box passes. Native compositor classes are **never applied with guessed settings**.
9. **OFX identities are VEGAS's vendors only** (Sony and VEGAS Creative Software prefixes); another vendor's plug-in with the same short name stays unknown.
10. **Newsprint is identified but not approximated** with another effect; Starburst and Newsprint are identity-only.
11. **Test Pattern presets** are drawn SandBox's way (full-range RGB; NTSC SMPTE with 75 % bars, PAL as EBU bars); only stored number 5 is mapped.
12. **Preview statistics count SandBox's draws**, not what a monitor displayed; guides, comparison and the status bar are browser preferences, never in projects or renders.

## For the owner

- **Approved by the owner on 2026-12-08:** reusing BananaV's *facts* about the DirectX audio plug-ins' settings layouts (word order and units of Reverb, Smooth/Enhance, Chorus, Vibrato and the ExpressFX Delay, Chorus and Flange/Wah-Wah), and the 0.2.3 request (mask facts, VegTips names); no code was copied or translated.
- **Also approved by the owner on 2026-12-08:** the other BananaV facts 0.2.4 relies on, listed in `THIRD_PARTY_NOTICES.md`: the controls (names, ranges, defaults) of the legacy video plug-ins VEGAS's inventory does not describe (Swirl, Gradient Map, Light Rays, Soft Contrast, Threshold, Wave, TV Simulator, Pinch/Punch, Film Effects), and for the Displacement Map and Height Map compositors their controls, the roles of their two inputs, the neutral value 128, the edge handling and the unit of Height Map's smoothness. No code or formula was copied; the compositor arithmetic is SandBox's own.
- **Your inventory** was used as evidence and is not in the repository or any delivered file; only the facts derived from it are in [veg-format.md](veg-format.md). None of its presets were imported into SandBox's factory library.
- **Collection requests** (`tools/vegas/README.md`): Newsprint with Type changed (to decode its type field), Deform with one control moved per saved project, a project with a non-default Master Bus (fader, mute, one Master FX), Test Pattern media with other presets, and short VEGAS renders of a few of the new effects for comparison. Running the inventory script version 2 on THE EPICNESS OF FLIPPY adds occurrence places and keyframe counts.
- **Please check in the app (nothing was compared with VEGAS):** the Master Bus on your own projects, how Reverb, Chorus and the ExpressFX effects sound next to VEGAS, Flippy's Difference tracks, and the new video effects on your footage.
- **Owner-side performance check (Dell G16 / RTX 4070):** see "Performance" above.

## Not verified / open

- **Nothing in 0.2.4 was compared with VEGAS output**: the nineteen video effects, the seven audio effects, the three compositors, Test Pattern and Flippy's Difference tracks are SandBox's own processing behind VEGAS's controls.
- **Not mapped:** legacy Deform (value order), Newsprint (no SandBox effect yet; type not decoded), the legacy Swirl, Light Rays, Soft Contrast, Threshold, Gradient Map, Wave, TV Simulator and NewBlue classes (settings layouts), the legacy Displacement Map and Height Map compositors, the Master Bus's native fields, Test Pattern numbers other than 5, Chorus tempo sync, Starburst's native settings. Unidentified: `2246E033`, `8EFD2490`.
- **The inventory script version 2 has not run inside VEGAS** (compiled with Mono against stand-in classes only).
- **Not run here:** `check_legacy.py`, `check_format1.py`, `check_v014.py` (0.1.x builds; the step that matters, 0.2.3 → 0.2.4, was checked with `check_v015.py` against the 0.2.3 build), `monkey.py`.
- **Performance on real hardware is unmeasured**: every figure above is software WebGL.
- No track meters, no event envelopes, no tempo-synchronized effects yet.

## Inventory for 0.2.5 (prioritized)

1. **Newsprint** (21 in Flippy): implement the effect, map its dot size, decode its type from one controlled sample.
2. **Legacy Deform** (687 records) and the most-used legacy plug-ins VEGAS lists under their own GUIDs (Swirl 24, Gradient Map 18, Light Rays 14, Soft Contrast 13, Threshold 13; NewBlue Motion Blur 20, Dream Glow 19, Zoom Blur 10): SandBox now has Swirl, Gradient Map, Light Rays, Soft Contrast, Threshold, Wave and TV Simulator, so each needs only its settings correspondence from controlled samples.
3. **Compare with VEGAS renders:** the new video and audio effects, the compositors, Flippy's Difference tracks, masks; adjust where VEGAS differs.
4. **The Master Bus's native fields** from a project saved with a non-default master.
5. **Pitch Shift's Preserve duration** with VEGAS's stretch modes (still partial in Flippy).
6. **Track meters**, **event envelopes**, regions, tempo sync for Chorus.
7. **Real-hardware performance** on the RTX 4070 (procedure above) and any optimization it calls for; on this VM the costs to address are the first block after a seek with long-history master chains (4.2 s) and Height Map at full size (3.9 s per frame in software GL).

---

# Record of 0.2.3 (kept for reference)

Written at the end of the Prototype 0.2.3 session; superseded where 0.2.4 above says so.

### Where things stood at 0.2.3

- **Version:** 0.2.3 (`package.json`, About dialog, `.sbx` files record `SandBox 0.2.3`).
- **Base:** 0.2.2 (`4214e73`), continued in place (same architecture). The work is committed in the agent's clone as stage commits after `4214e73` (history in `sandbox-history-0.2.3.bundle`) and delivered as files into the owner's working folder. **Nothing was pushed, merged, published or released.** The owner's `.veg` projects and media stay in the git-ignored `tests/e2e/media/`.
- **Project format 9.** 0.2.3 opens formats 1–8 with their meaning and saves format 9, which 0.2.2 refuses with its "newer SandBox" message. Opening a format 8 project never applies its kept native masks (Re-evaluate does, on request). Native `.veg` files are only read.
- **Dependencies:** unchanged; no new or upgraded dependency. **No third-party code copied.** BananaV (`b90f413…`, still its current revision) was consulted for mask facts only; the VegTips list (MIT) for plug-in names only. Both are listed in `THIRD_PARTY_NOTICES.md` and [veg-format.md](veg-format.md).

### What 0.2.3 changed

| Area | 0.2.2 | 0.2.3 |
|---|---|---|
| Track display colour | Header and a 3 px band on events | **Whole events**: body, label bar, label text (the higher-contrast of two), waveform, for video, audio and generated events, new, moved and existing, at every zoom including compact rows; the selected accent and the missing-media warning stay; presentation only |
| Pan/Crop masks | Native masks kept, not applied | **Editable Bézier masks** in the Pan/Crop window's **Mask** mode: pen (click for corners, drag for handles, close on the first anchor or Enter), normal edit (anchors, handles, whole paths; Shift adds, Alt splits a handle), add/remove anchor, split tangent, rectangle and ellipse (Shift square/circle, Ctrl from the centre), transform (move, scale, rotate); several paths, each positive, negative or disabled, with opacity, feather (none, in, out, both; 0–50 % of the shorter side), anti-alias, open/closed; path list (order, duplicate, delete), anchor fields (point, handles, kind), path fields (position, size, rotate by, flip); a coverage overlay; Apply to FX; Live Preview; every gesture one undo step |
| Mask animation | — | Its own **Mask** keyframe lane (Event FX keyframe view and the Pan/Crop window): keys at the cursor, the six curves, per-path opacity and feather rows; paths interpolate by id, anchors when their ids match (otherwise the earlier key holds) |
| Rendering | — | Masks rasterized per frame (CPU, cached as a texture per shape and size) and applied on the GPU after the post-Pan/Crop effects: cut, or with Apply to FX a mix of the unprocessed and processed picture; unmasked events keep their exact paths |
| Native masks | Kept, reported "not applied" | **Applied at import** with ids and times kept exactly (64-bit as decimal strings); findings for older layouts, unknown kinds, clamped feathering, topology changes, duplicates, truncation |
| Re-evaluate | Effects only | Also **masks** of projects imported by 0.2.2 (mask-only events included): previewed, Cancel restores, Apply is one undo step; never over a user's mask, never a mask the user removed, never twice |
| Copied effects | Copies, splits and pastes could share native provenance | **`cloneEffects`**: every copy has its own effect ids (video and audio) and its records follow them, so the report, recovery and deletions stay coherent |
| Reports | Counts of sampled findings could overstate | The current report says how a count is known: exact, as imported (`12×*`), or a range after removals (`3–12×`); JSON schema 3 |
| Native names | 11 legacy classes named | +18 from the VegTips list (VEGAS legacy Threshold, Wave, Border, Chroma Blur; Displacement Map and Height Map compositors; 12 NewBlue legacy plug-ins), names only |
| Research tools | — | `tools/vegas/SandBoxInventory.cs`, a **read-only** VEGAS script listing installed plug-ins (and, if asked, the open project's effects with OFX parameter names) to a JSON file the owner chooses |
| Format | 8 | 9 |

**Defects found and fixed during verification** (each has a check): the mask editor's pen dropped a new anchor when the pointer moved before release (the drag was recomputed from the transaction's base); the transform box mixed source and reference coordinates; ending a gesture with no movement reverted it; clicks of click-only tools fell through to panning; THE EPICNESS OF FLIPPY's 7th mask was described in 0.2.2's notes as the 17-anchor shape (it has 59 anchors, feathered out by 3 %); a mapped mask with no paths reported as applied (now "removed"); **the mask path's X field had the same accessible name as the Pan/Crop window's X** (an older check, `check_v012`, found two fields named "X"; the mask fields are now "Path X", "Path Y", "Path width", "Path height", "Path opacity", shown short).

### Verified here (Linux VM, headless Chrome with software WebGL)

Every result below was produced in this session on the final code (2026-12-07), not carried over. The harness asks Chrome for SwiftShader; the WebGL renderer Chrome reports is **ANGLE on Mesa's llvmpipe**: software, no GPU.

- `npm run check` and `npm run build` pass. **`npm test`: 331 tests pass** (new: `mask` 17, `maskRecover` 5, `stageA023` 4, `research023` 3; extended: `current`, `fuzz`). **The random-edit fuzz passes 300 seeds** (`FUZZ_SEEDS=300`), now with Pan/Crop masks and mask keys mixed into the edits (every state saves and reopens exactly).
- **`check_v023.py`: 51/51** through the real interface (see AGENTS.md): track colours on whole events by canvas pixels (**C**, 8); mask drawing, editing, typed fields, modes, opacity, feathering, anti-aliasing, transform, Apply to FX in the preview and in an MP4 render read back by ffmpeg, save and reopen in format 9 (**A**, 20); mask keyframes, a split that changes no frame, a pasted copy, rate and reverse, Replace Media by a smaller file, undo, reopen (**B**, 10); THE EPICNESS OF FLIPPY's masks (**D**, 5); a format 8 project's masks recovered by Re-evaluate with preview, Cancel, one undo step and the user's masks left alone (**E**, 7).
- **GPU vs CPU references** (`check_effects.py`): all 93 rows pass, including **7 mask rows** (cut through a 2× zoom, Apply to FX inside only, Apply to FX with no post effect changing nothing, negative feathered at 60 %, two paths feathered out with HSL after, effects before and after Pan/Crop): largest difference 1 level of 255.
- **Older suites, final build:** `check_v022` 84/84 (two expectations updated for intended 0.2.3 changes: format 9 is accepted where format 8 was required, and Flippy's 7 masks are counted across the new mask rows instead of one "kept" row), `check_v021` 45/45, `check_v020` 52/52, `check_export` 12 (every failure path), `check_integrity` 19, `check_features` and `check_timeline` (all 12 checks true each), `check_rotation`, `check_sync_scale` (A/V offset 0.0 ms). **With the owner's own projects** (`test 0.1.2.sbx`, `test 0.1.3.sbx` and their renders, staged from the owner's `tests` folder into the git-ignored media folder): `check_pancrop` 47, `check_lifecycle` 16 (12 reopen-and-relink cycles: JS heap 10.1 → 10.3 MB, no growth), `check_owner_project` 17 (now run: its baselines were copied under the names it expects), `check_v012` 68, `check_v013` 46 (one expectation updated: the keyframe hierarchy lists the new Mask lane after Pan/Crop); no failures.
- **0.2.2 → 0.2.3 parity** (`check_v015.py` with a 0.2.2 build made from `4214e73`): a project made and saved by that build shows **all 40 preview frames identical** in 0.2.3, saves as format 9 and reopens to itself; part B passes. (Its first check fails as expected: it expects the 0.1.4-era format.)
- **0.1.3 → 0.2.3 parity** (`check_v014.py` part A with a 0.1.3 build made from `45d5025`, not run in 0.2.2): the owner's `test 0.1.3.sbx` shows **all 304 preview frames identical** at full quality; the full and region renders match the 0.1.3 build within encoder run-to-run differences with identical decoded audio, and match the owner's own 0.1.3 baseline renders (42/42 frames). Part B 56/56. These two parity checks and `check_v014` ran on the build just before the last change (the mask rasterizer's windows, which touches masked events only; none of these projects has a mask); every other check above ran on the final build.
- **Renders read back independently** with ffmpeg in `check_v023` (a masked event with Apply to FX: inside inverted, outside untouched, within 2 levels), `check_v013`, `check_v014` and `check_v022`.
- **The inventory script** compiled with Mono `mcs -langversion:5` together with stand-in classes and produced the expected JSON (outside VEGAS only).

#### The owner's `.veg` projects, compared with the 0.2.2 reports

Findings counted per status (instances), 0.2.2 → 0.2.3; the full 0.2.3 reports are delivered next to the 0.2.2 ones (`… REPORT 0.2.3.txt`).

| Project | Tracks, events | Implemented | Inferred | Partial | Preserved | Unsupported |
|---|---|---|---|---|---|---|
| THE EPICNESS OF FLIPPY (VEGAS 11.1) | 7, 1,455 | 2,908 → **2,915** | 143 → 143 | 270 → 270 | 882 → **875** | 4 → 4 |
| X Goes Crazy (11.1) | 2, 628 | 618 → 618 | 67 → 67 | 1 → 1 | 36 → 36 | — |
| CoolVEGReplace (12) | 7, 774 | 524 → 524 | 2 → 2 | 5 → 5 | 14 → 14 | 1 → 1 |
| scan (VEGAS 8) | 24, 7,943 | 14,225 → 14,225 | 500 → 500 | 1 → 1 | 10 → 10 | — |

- **THE EPICNESS OF FLIPPY:** its **7 masks are applied** (6 × 17 anchors feathered both ways by 2 % on "Video 1"; 1 × 59 anchors feathered out by 3 % on "Video 4", on an animated Pan/Crop), reported "Pan/Crop masks applied … not yet compared with a VEGAS render". Through the interface (`check_v023` D) the imported mask changes the picture (mean 321.3 against 406.1 with the mask off, media relinked to `fredcrazy.mp4`). Fourteen formerly unidentified classes now carry names (e.g. NewBlue Motion Blur 20, Dream Glow 19, Threshold 12, Zoom Blur 10), still kept, not rendered. Unchanged: 686 legacy Deform records (value order unknown), the Custom compositor on 4 tracks (Source Alpha used), Pitch Shift's Preserve duration (partial).
- **X Goes Crazy, CoolVEGReplace:** names only (Threshold, Wave; NewBlue Wiggle, Wave, the legacy Displacement Map compositor as a Track FX).
- **scan:** unchanged (no masks, no newly named classes).

#### Research outcomes

- **Custom compositor `{C8C5F00A-EA00-429D-8611-9B07E90692D1}` (Flippy, 4 tracks): still not identified.** Checked this session: the VegTips Video FX list (it gives VEGAS's legacy Displacement Map `A0EA25A6` and Height Map `784AC605` compositor classes and the OFX Bump Map; this class is none of them) and a web search for the GUID (no result). The VEGAS Pro 18 manual names Displacement Map, Height Map and Bump Map as the bundled compositors, so a legacy Bump Map class is possible but not established. **Blocker:** the class's name in a VEGAS installation; the inventory script lists it. Source Alpha stays in use, disclosed.
- **Legacy Deform `{F4205AB4…}` (687 records): encoding established, order not.** New, measured on every record (`tests/research023.test.ts`): each instance has exactly one keyframe at time 0 that holds a full copy of the 112-byte settings, and 446 records keep all-zero settings with their values only in that keyframe; slot 0 and the ten values of slots 4–13 are **16-bit slider positions** ((n − 32767.5) / 32767.5, n an integer 0–65535); words 1 and 2 are the integers 1 and 0; slot 3 holds no setting. Which control each of the ten values is cannot be read from the corpus, and VEGAS's scripting interface cannot read non-OFX parameters (forum finding), so **controlled samples** are the only route (one control moved per saved project). Not mapped.
- **Modern OFX Deform:** no instance in the corpus; its parameter names are not established from a primary source (BananaV's own Deform uses its own parameter names, which are not evidence of VEGAS's). Not mapped; the inventory script (Yes, on a project using it) would list the names.
- **Legacy Linear Blur `{8DBE8301…}` (scan, 214):** not in the VegTips list; stays an **inferred** identity (two numbers shaped like Angle and Amount), as in 0.2.2.
- **Names (VegTips, MIT, names only):** 18 legacy classes named (see [veg-format.md](veg-format.md)); still unidentified: `F32240A5` ("Newspaper", 21), `2246E033` (8), `4F0EAA90` (1), `8EFD2490` (1).
- **OFX Bézier keyframes:** none in the corpus (all 83 OFX keys are linear); behaviour unchanged (Bézier keys would become linear, reported).
- **Color Curves animation:** none of the 62 Color Curves records is keyed; nothing to carry.
- **Pitch Shift automation:** all 708 instances are event effects; the manual describes effect automation for track and bus effects only; no record carries automation; nothing to carry.
- **Non-effect recovery:** masks are now recovered by Re-evaluate (above); other kept native data (3D Track Motion parts, event envelopes, regions, unknown track switches) has nothing new SandBox can apply yet.
- **The VEGAS-side inventory utility** (`tools/vegas/SandBoxInventory.cs`): written, compiled with Mono `mcs` at C# 5 and run against stand-in classes (folder walk, duplicates across folders, ClassID refusals for OFX, IsOFX throwing for legacy plug-ins, OFX parameter names, types, values and choices, track compositors, the project's file name without its folder, JSON escaping). **Not run inside VEGAS.**

#### Mask performance

Measured with `measure_v023.py` on this VM (headless Chrome, **software WebGL**: ANGLE on Mesa llvmpipe; no GPU; numbers are not RTX 4070 figures, and repeated runs vary by up to about ±40 % here). The mask's coverage is rasterized on the CPU once per shape and size and cached as a texture; it is then applied on the GPU in one pass.

- **CPU rasterization alone** (`maskCoverage` at 1280 × 720, median of 20): before this session's window optimization → after (two runs). Sharp rectangle 9.0 → 6.1–6.4 ms; ellipse feathered both ways by 5 % 35.3 → 20.8–32.6 ms; a smaller animated ellipse 35.2 → 8.8–12.7 ms; four feathered paths (one negative) 118.6 → 34.4–43.3 ms. The optimization works inside each path's window (its bounds grown by the feather's spread) and gives the same 8-bit coverage as the whole-picture computation (`tests/mask.test.ts`, 40 random cases).
- **Paused redraws** of a 1280 × 720 clip in a 1920 × 1080 project (preview canvas 768 × 432; draw plus a GPU read-back; mean of 40): no mask 6.1 ms; static rectangle 10.7; feathered ellipse 11.7; four feathered paths 12.6. Stepping one frame per redraw (20 positions): no mask 10.0 ms; the static feathered ellipse 14.6; the animated ellipse 22.6 (its coverage changes every frame; positions already visited are cached). With a Gaussian Blur after Pan/Crop: blur alone 107 ms, blur and a cut mask 117, blur with Apply to FX 140 (the blur dominates in software GL).
- **THE EPICNESS OF FLIPPY** (media relinked to `fredcrazy.mp4`), 28 paused frames over its 7 masked events: median 34.5 ms with masks, 38.3 ms with masks off (no measurable difference); a 3 s MP4 render from the first masked event: 16.4 s (5.5 fps) with masks, 14.9 s (6.0 fps) without (about 10 % more).
- **Reading:** a static mask costs one rasterization and then a texture pass; an animated feathered mask costs a CPU rasterization per new frame (tens of milliseconds at full source size here), which in playback is reduced by the preview's sampling level and in rendering runs at the source's size. If the owner-side check shows animated feathered masks dropping frames on the RTX 4070, moving the feather blur to the GPU is the next step (0.2.4 inventory).

**Owner-side check (Dell G16 / RTX 4070):** as for 0.2.2 (`npm run build`; the four `.veg` files in `tests/e2e/media/veg/`, `fredcrazy.mp4` and `tests/e2e/make_media.sh`'s media in `tests/e2e/media/`; Python with Playwright), then `python tests/e2e/measure_v023.py` (writes `tests/e2e/out/measure_v023.json`). For GPU figures remove the software-WebGL flags in `harness.py`'s `launch` for that run. By hand: in THE EPICNESS OF FLIPPY, play over a masked shot with the preview at Auto and note whether the picture keeps up; draw an ellipse mask with 20 % feather on a 1080p clip, animate it over two seconds and play it.

### Decisions made without the owner's guidance

1. **Feathering model is SandBox's own**: a Gaussian over the filled shape with reach r = amount × the shorter side of the event's reference picture (σ = r / √(2 ln 255)); Out = min(1, 2v), In = max(0, 2v − 1), Both as blurred. VEGAS's exact falloff is not documented and was not measured.
2. **Apply to FX** follows the manual and BananaV's reading: effects after Pan/Crop are limited to the mask (a mix of the picture before and after them); effects before Pan/Crop are never masked; without post effects Apply to FX changes nothing.
3. **Mask keys are content-anchored** (animation time), like every Pan/Crop key: splits, trims, rate and reverse keep the mask on the picture.
4. **Topology changes between keys** (anchor ids differ) do not morph: the earlier key's path holds until the next key (reported "partial" for native masks).
5. **Native ids and times are decimal strings** in format 9 (lossless 64-bit); format 8 files' numbers are converted on load.
6. **Unknown anchor kinds become corners; feather amounts above 0.5 are clamped** (both reported).
7. **Recovery is conservative:** a kept native mask is applied only to an event without a mask; a user's own mask is counted and left; a mask the user switched off, deleted or edited is not offered again; mask-only events (no effect records) are eligible.
8. **Mask texture size** follows the source's sampling level, halved until at most 4096 × 4096; the workspace overlay is rasterized at up to 480 px.
9. **Event colours** are derived from the track colour (body mixed 50 % toward the background, label bar 22 %; for generated media 42 % and 12 %; text the higher-contrast of two; waveform toward light); the selected event keeps the accent label bar; offline events keep the warning body.
10. **The Mask lane is always listed under Pan/Crop** in the keyframe view (as VEGAS's Pan/Crop window lists it), mask or not; per-path opacity and feather rows for up to 16 paths.
11. **Mask editor preferences** (last tool, overlay) are stored in the browser's preferences, never in projects.
12. **Sampled report counts**: a carried finding whose import recorded only some places shows `N×*` (as imported) or a range after removals, instead of a possibly overstated exact count.
13. **VegTips names** are shown as "NewBlue … (legacy)" or "… (legacy)" to keep them apart from SandBox's own components; none is mapped to processing.
14. **The inventory script** reads VEGAS objects only through reflection (so a missing property is `null`, never a crash), uses C# 5, records the project's file name but not its folder, and writes only the file chosen in the Save dialog.

### For the owner

- **Approval asked:** reusing BananaV's *facts* about masks (anchor kinds, path composition order, feather amount basis, Apply to FX placement) and the VegTips list's *names* (MIT), as listed in `THIRD_PARTY_NOTICES.md`; no code copied or translated. *(Approved by the owner on 2026-12-08.)*
- **Run the inventory script once** (`tools/vegas/README.md`): with THE EPICNESS OF FLIPPY open and **Yes**, it should name the Custom compositor `{C8C5F00A…}` and list the OFX parameters VEGAS exposes. Nothing is changed and nothing is sent; share the JSON only if you want to.
- **Controlled VEGAS samples** (the table in `tools/vegas/README.md`): Deform with one control moved per project (the encoding is known; the order is not), the legacy Linear Blur, OFX Bézier keyframes, Color Curves with two keys, and a few masks rendered to stills by VEGAS (positive, negative, each feather type, Apply to FX on and off) to compare SandBox's feathering and anti-aliasing.
- **Please check in the app (none was compared with VEGAS):** the mask tools on your own footage, Flippy's masked shots, how feathering looks next to VEGAS, and the track colours on your timelines.
- **Owner-side performance check (Dell G16 / RTX 4070):** see "Mask performance" above.

### Not verified / open

- **Nothing in 0.2.3 was compared with VEGAS output**: mask feathering, anti-aliasing, path composition and Apply to FX follow the manual, BananaV's reading and SandBox's own model.
- **Not identified:** the Custom compositor `{C8C5F00A…}`, `F32240A5` ("Newspaper", 21), `2246E033` (8), `4F0EAA90`, `8EFD2490`; the legacy Linear Blur and Invert stay inferred.
- **Not mapped:** legacy Deform (order unknown), modern OFX Deform (absent from the corpus; parameter names not established), the other named legacy classes; OFX Bézier keys (none in the corpus) still become linear; Color Curves stay static (no keyed instance exists); Pitch Shift has no automation to carry (event effects).
- **The inventory script has not run inside VEGAS** (compiled and checked against stand-in classes only).
- **Not run here:** `check_legacy.py` and `check_format1.py` (0.1.1–0.1.2 builds; the step that matters, 0.2.2 → 0.2.3, was checked with `check_v015.py` against the 0.2.2 build), `monkey.py`.
- **Performance on real hardware is unmeasured**: every figure above is software WebGL.

### Inventory for 0.2.4 (prioritized)

1. **Legacy Deform** (687 records, the largest unrendered item in the corpus): map it once controlled samples give the order of its ten 16-bit values (the reader, the 16-bit decoding and SandBox's Deform exist; only the correspondence is missing).
2. **Compare masks with VEGAS** on Flippy's shots and a few controlled masks (feather falloff, anti-aliasing, Apply to FX), and adjust SandBox's model where VEGAS differs.
3. **The Custom compositor `{C8C5F00A…}`** (4 Flippy tracks): identify it with the inventory script; implement it only if it is a compositor whose behaviour can be established (e.g. a legacy Bump Map).
4. **Most-used named legacy plug-ins** (each needs its own settings correspondence from samples): Swirl (24), NewBlue Motion Blur (20), Dream Glow (19), Gradient Map (18), Light Rays (14), Soft Contrast (13), Threshold (13), Zoom Blur (10); and the unidentified `F32240A5` "Newspaper" (21).
5. **Pitch Shift's Preserve duration** with VEGAS's stretch modes (267 partial findings).
6. **Event envelopes and regions** (kept and reported today).
7. **Comparing 0.2.1–0.2.2 components with VEGAS renders** (Track Motion, Shadow/Glow, blurs, track plug-ins, envelopes): none has been compared.
8. **OFX Bézier keyframes and Color Curves animation**, only if samples show them in use.
9. **Real-hardware performance** of masks, Shadow/Glow and dense projects on the RTX 4070 (the owner-side procedure above), and any optimization it calls for (for example rasterizing animated masks on the GPU).

---

# Record of 0.2.2 (kept for reference)

Written at the end of the Prototype 0.2.2 session; superseded where 0.2.3 above says so.

### Where things stood at 0.2.2

- **Version:** 0.2.2 (`package.json`, About dialog, `.sbx` files record `SandBox 0.2.2`).
- **Base:** 0.2.1 (`9c7d176`), continued in place (same architecture). The work is committed in the agent's clone as stage commits after `9c7d176` and delivered as files into the owner's working folder. **Nothing was pushed, merged, published or released.** The owner's `.veg` projects and media stay in the git-ignored `tests/e2e/media/`.
- **Project format 8.** 0.2.2 opens formats 1–7 unchanged in meaning and saves format 8, which 0.2.1 refuses with its "newer SandBox" message. Opening never rewrites a file; saving over an older-format file asks first. Native `.veg` files are only read.
- **Dependencies:** unchanged; no new or upgraded dependency. **No third-party code copied.** BananaV (revision `b90f413…`) was consulted for facts about VEGAS's files only (listed in [veg-format.md](veg-format.md) and `THIRD_PARTY_NOTICES.md`); every 0.2.2 effect, motion and envelope computation is SandBox's own.

### What 0.2.2 changed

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

### Verified here (Linux VM, headless Chrome with software WebGL)

Every result below was produced in this session on the final code (2026-12-07), not carried over.

- `npm run check` and `npm run build` pass. **`npm test`: 302 tests pass** (new: `motion`, `newfx`, `tracks022`, `presets`, `current`, `waveform`; extended: `veg`, `projectFile`, `recover`, `retime`). **The random-edit fuzz passes 300 seeds** (`FUZZ_SEEDS=300`).
- **`check_v022.py`: 84/84** through the real interface: **T** track menus (envelopes, pan type, switches, Duplicate Track, groups, colors, Default Track Properties), F2 rename, the pan field, envelope points added by double-click, dragged and typed with the mix following per sample, event opacity and gain lines, a video mute envelope, save and reopen; **M** Track Motion (typed box, rotation, 2D Shadow and Glow, keyframes on Position and Shadow, Parent Motion, Duplicate Track) with MP4 renders read back by ffmpeg; **P** user presets (save, overwrite with confirmation, protected factory names, rename, drag by id, reload, export, delete, import; Track Motion presets); **C** compact Color Curves and Infrared; **G** Grouped Project Media commands on three entries bound to one file; **R** Re-evaluate on THE EPICNESS OF FLIPPY (preview, Cancel restores, Apply is one undo step), the Original and Current reports across save and reopen, and no stale report after New Project; **N** the four `.veg` projects' 0.2.2 mappings; **S** a paused picture with three events reading one file at different times drawn at every seek.
- **GPU vs CPU references** (`check_effects.py`): all rows pass, including the 0.2.2 rows (Gaussian and Linear Blur, Deform, Track Motion boxes, Shadow and Glow).
- **Older suites, current build:** `check_v021` 45/45, `check_v020` 52/52, `check_export` (12, every failure path), `check_integrity` (19), `check_features` and `check_timeline` (all checks true, including "scrub: the latest position wins"), `check_rotation`, `check_sync_scale` (A/V offset 0.0 ms). **With the owner's own projects** (`test 0.1.2.sbx`, `test 0.1.3.sbx`, staged from the owner's folder into the git-ignored media folder): `check_pancrop` 47 passed, `check_lifecycle` 16 passed (12 reopen-and-relink cycles: no JS heap growth), `check_v012` 68 passed, `check_v013` 46 passed, `check_v014` part B 56 passed; no failures.
- **0.2.1 → 0.2.2 parity** (`check_v015.py` with the 0.2.1 build): a project made and saved by 0.2.1 shows **all 40 preview frames identical** in 0.2.2, saves as format 8 and reopens to itself; part B passes. (Its first check fails as expected: it expects the 0.1.4-era format.)
- **Renders read back independently** with ffmpeg in `check_v022` part M (Track Motion region and whole project) and `check_v013` (29.97 fps region: 30 frames).

#### The owner's `.veg` projects, compared with the 0.2.1 reports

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

#### Research outcomes

- **Flippy's custom compositor `{C8C5F00A-EA00-429D-8611-9B07E90692D1}`: not identified.** The four track blocks are 0xB4 bytes each (mode −1, level 1, the class at 0x6C, nothing else non-zero); no other chunk names the class or holds compositor settings; BananaV reads only modes 1, 2, 3, 12 and treats the rest as Source Alpha; a web search found nothing. Kept, Source Alpha used, disclosed in reports and before rendering. Needs a controlled VEGAS sample (see "For the owner").
- **Legacy Deform `{F4205AB4…}`: identity confirmed by name only** (a public VEGAS plug-in list), not mapped: ten values in −1…1 match the OFX Deform's parameter count, but their order cannot be established from the corpus.
- **Legacy Linear Blur `{8DBE8301…}`** (scan, 214): mapped as an **inferred** identity (two numbers shaped like Angle and Amount; no source names the class).
- **scan's Track Motion:** the identity box with an invisible 2D Shadow (intensity 0); carried, changes nothing.
- **scan's track pan envelopes:** four, every point at the centre; carried (the sign convention is not exercised by the corpus).
- **Track switches:** header bit 0 = Mute (BananaV's tests; **inferred**: no corpus track has it); bits 0x10 and 0x100000 seen, meaning unknown, kept and reported; Solo not found; Invert Phase read from the audio settings (all zero in the corpus); the track pan type is not stored where SandBox reads (Balance 0 dB used, reported).
- **Masks:** layout read (research from BananaV, confirmed on Flippy's 7 masks: one keyframe, one closed antialiased positive path of 17 anchors, feather 0.02 both ways).

#### Dense projects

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

### Decisions made without the owner's guidance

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

### For the owner

- **Approval asked:** reusing BananaV's *facts* for 0.2.2 (track plug-in record layouts, mask layout, envelope kinds, Track Motion layout, the track mute bit, the blur range-to-sigma relation), as listed in `THIRD_PARTY_NOTICES.md`; no code copied or translated.
- **Controlled VEGAS samples that would settle open questions:** a track with the Custom compositor `{C8C5F00A…}` in a fresh project (and the compositor's name in VEGAS's dialog); legacy Deform with one parameter changed at a time; a muted track and a soloed track; a track per pan type; a pan envelope at full left; a masked event with two paths and an animated mask; renders of each for comparison.
- **Please check in the app (none was compared with VEGAS):** Track Motion, Shadow and Glow on your projects; the three blurs and Deform; the track plug-ins' sound; envelopes' feel; the compact Color Curves editor; the Grouped media commands.
- **Owner-side performance check (your Dell G16 / RTX 4070):** see "Dense projects" above.

### Not verified / open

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
