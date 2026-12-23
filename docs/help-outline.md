# Help: chapters, status and coverage

The guide is in `help/` (one Markdown file per chapter; `help/README.md` has the rules). The build
turns it into the editor's Help window (F1) and the public pages under `/help/`, plus a generated
Reference (`/help/reference/` and Help › Reference in the editor: shortcuts from
`src/ui/shortcuts.ts`, components from `src/core/components.ts`, and, in the editor only, the
browser's measured capabilities).

**Status (0.3.1):** all twelve chapters are written. The text was drafted with AI assistance in the
style of the owner's private writing sample and checked against the 0.3.1 source; it awaits the
owner's review and wording approval. `npm test` (`tests/v031.test.ts`) keeps every chapter present,
in order, substantive and free of broken links, anchors and pictures; `tools/site/audit-dist.mjs`
checks the same on the built pages.

**0.3.2:** the chapters that describe what changed were updated in the same change (devices, media,
audio, video-effects, preview-and-render, settings, troubleshooting, getting-started, history), drafted
the same way and awaiting the owner's review: the support table's owner-tested labels, touch editing of
pitch and effects, the Space bar modes, descriptions, and HEVC with its workaround.

**0.3.3:** timeline (Selecting events: the Edit and Selection tools, the options, what stays), devices (touch screens,
the iPad row, phone and detailed-editor limits) and history, drafted the same way, awaiting the owner's
review.

## Chapters

| File | Title | Covers |
|---|---|---|
| `getting-started.md` | Getting started | Purpose, local-first, alpha status, browser needs, Welcome, workspace areas, a first edit start to finish. |
| `projects.md` | Projects, saving and recovery | `.sbx` references, New/Open/Save/Save As/Rename, the unsaved dot, saving per browser, Recent, autosave and recovery per tab, update reload, formats, Project Properties. |
| `media.md` | Media | Import types vs decoding, entries and groups, the Project Media menus, Media Properties and Sound starts at sample, Replace Media, missing media, looping and subclips, images. |
| `vegas-projects.md` | VEGAS projects | Read-only import, measured versions, locating media, what comes across, the report's statuses, missing plug-ins policy, Re-evaluate, TEOX powers and the 0.2.7-render fix, limits. |
| `timeline.md` | The timeline | Tracks and their menus, selection, groups, move/trim/split/slip, clipboard and Paste Repeat, snapping and quantizing, fades/crossfades/transitions, level lines, speed and velocity, takes, markers/regions/time selection, Auto Ripple, undo and Live Preview, touch. |
| `video-effects.md` | Video effects, Pan/Crop and compositing | The four FX scopes and their order, adding effects, the Event FX window and chain order around Pan/Crop, presets, keyframes and curves, Pan/Crop, masks, Picture in Picture, Track and Parent Motion, compositing modes and parents, custom compositors, generators, transitions, a worked example. |
| `audio.md` | Audio | Event gain/fades/channels/pitch/rate, Audio Event FX and event-only effects, tracks, pan types, envelopes, the Master Bus, monitoring vs rendering, loud mixes, limits. |
| `preview-and-render.md` | Preview and render | The shared path, preview controls, Render As options, formats, progress and Cancel, where files go per browser, temporary render files, checking a render. |
| `settings.md` | Settings and configurations | Reach of settings, the eight groups, accent and control size, layouts, setups and defaults, profiles, backup and restore, resets, per-address storage. |
| `devices.md` | Devices and browsers | Measured capabilities, the support table (tested / not tested yet / cannot run), files and downloads per device, touch gestures, mobile limits, moving between devices. |
| `troubleshooting.md` | Troubleshooting | Failed or slow start, unsupported browser, running from source, missing or undecodable media, sync, failed renders, lost graphics, storage, versions, updating safely, maintenance, privacy, reporting. |
| `history.md` | History | One line or two per release from 0.1 to 0.3.4, linking the roadmap and status. |

## Coverage: features → where they are explained

| Feature family | Chapter (and Reference) | Main way in | A limit stated there |
|---|---|---|---|
| Projects, saving, autosave, recovery, update reload | projects, troubleshooting | File menu, Welcome, notices | Autosave is browser storage, not a backup; downloads instead of saves without a save picker |
| Media import, entries, Replace, relink, loop | media | Ctrl+I, Project Media menus, File › Locate Missing Media | Picking a file is not decoding it |
| VEGAS import, reports, policy, Re-evaluate, recursion | vegas-projects | File › Import VEGAS Project, File › Native Compatibility Report | Measured on VEGAS 8.0, Pro 11.1 and 12.0 only; some legacy and third-party effects |
| Editing (tracks, events, snapping, ripple, takes, markers) | timeline (Reference: shortcuts) | Timeline, Edit/Insert/Options menus | Grouping, Ignore Event Grouping |
| Video FX, Pan/Crop, masks, motion, compositing, generators, transitions | video-effects (Reference: components) | Side pane tabs, Event FX window, track menus | What changes no picture has no keyframes (video-effects) |
| Audio events, tracks, envelopes, Master Bus, monitoring | audio (Reference: components) | Event and track menus, Master Bus panel | Stereo only, no busses, no MP3 render |
| Preview, Render As, formats, snapshots | preview-and-render (Reference: browser) | Preview toolbar, Ctrl+M | Format availability per browser; MP3/WMV/AVI unavailable |
| Themes, background and accent color | settings | Ctrl+, › Appearance | Only the editor changes, never a picture |
| Event switches, heal, gaps, attributes, sync | timeline | An event's menu, Event Properties | Heal only joins pieces that still fit |
| Subclips | media | Project Media, Subclip and Media in an event's menu | An event of a subclip is never longer than it, but with Loop; past a shorter file it is black and silent |
| Stretch methods, formants | audio | Stretch Method, Event Properties | Not élastique: VEGAS's stretch sounds different |
| Settings, layouts, profiles, backup | settings | Ctrl+, | Settings are per browser and per address |
| Browsers, devices, touch | devices (Reference: browser) | Help › Reference › This browser | Untested combinations named as such; phones not recommended for full editing |
| Event Pitch without a keyboard | audio, devices | Timeline toolbar › Pitch, Edit › Event Pitch… | The event's own pitch, not an effect |
| Space bar Play/Pause or Play/Stop | preview-and-render, settings | Preview transport toggle, Settings › Preview & Performance | Home still goes to the project's start |
| Effect descriptions, choosing a preset to apply | video-effects | Effect browser menu, Settings › Workspace | Search still reads hidden descriptions |
| HEVC and undecodable files | media, troubleshooting | The import message | Depends on browser, hardware and profile; convert to H.264/AAC MP4 |
| Errors, privacy, reporting | troubleshooting | Startup page, Help › Report a Bug | No automatic upload of anything |

## Not implemented (never documented as available)

MP3 render (needs an approved encoder dependency), WMV/AVI, busses and a mixing console, 3D Track
Motion, Smart Zoom, video stabilization, scripting and custom effects, Bézier time curves, optical-flow
resampling, output rotation, non-square pixels, 5.1 audio, offline/installable app.

## When the program changes

A change to a menu, shortcut, dialog, setting or support status that a chapter describes updates the
chapter in the same change. Lists of components and shortcuts are not copied into chapters: link to
the Reference (`reference:components`, `reference:shortcuts`, `reference:browser`). The few counts
the chapters and the README state ("74 Video FX") are compared with the registries by
`tests/v031.test.ts`, which fails when one goes stale.
