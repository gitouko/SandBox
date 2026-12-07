# Roadmap

Updated at the end of Prototype 0.1.5 (2026-12-06). Items past 0.1.4 are directions, not
commitments: each gets its own specification and owner approval before work starts.

## Product mission

SandBox is a free, open-source (GPL-3.0-or-later), browser-based video editor for YouTube Poops,
YTPMVs and any other creative editing, with the editing model VEGAS users know (events, tracks,
Pan/Crop, FX chains, compositing, keyframes) and no installation. These hold for every release:

- **Local-first.** Media is read from the user's disk and never uploaded or copied; rendering
  happens on the user's machine. No mandatory accounts, no telemetry or tracking, no network
  requests beyond loading SandBox's own files.
- **Projects are data.** `.sbx` files never contain executable content; opening an older project
  never rewrites it.
- **What you see is what you render.** Preview, playback and export share one picture path and one
  mix; changes are previewed live before they are applied (Live Preview, mandatory since 0.1.4).
- **Owner control.** New or upgraded dependencies, third-party code, design-system changes and
  public releases need the owner's approval.

## Release strategy

1. **Prototypes 0.1.x** build the editing core feature by feature, each verified against the
   owner's own projects for legacy parity (older projects open and render as before).
2. **0.1.5**: stabilization and the items 0.1.4 left for the owner to decide (built at the owner's
   request before the owner's hardware testing of 0.1.4; that testing now covers both).
   Further 0.1.x releases only for fixes the owner's testing finds.
3. **0.2.0**: VEGAS project (`.veg`) import.
4. **0.2.x**: more Video FX, transitions, generators and audio effects.
5. **Design phase**: the owner approves a design system before any interface reconstruction.
6. **Public launch**: after owner acceptance on the supported browsers and hardware, with the
   distribution reviewed (one README, licenses and notices, no private test media).

## 0.1.4: compositing, track processing and precision editing (done)

Compositing modes and parent/child groups, Track FX, Video Output FX, Audio Track FX (Gain,
Stereo Pan/Balance), audio fades, Live Preview, Project Properties with a musical ruler and grid,
snapping and quantizing options, markers, metronome, Paste Repeat, selection improvements,
External Video Preview, snapshots, Recent Projects, Rename Project, format 4. See
[status.md](status.md) for the evidence and the decisions taken.

## 0.1.5: stabilization and seamless editing (done)

Splits inside crossfades and fades change nothing (split chains), bounded pitch processing for
long events, a four-band Parametric EQ (block-independent), Difference Squared beside Soft Light,
format 5, and a stability pass with seeded random-edit and random-interaction tests. See
[status.md](status.md).

## Later 0.1.x / 0.2.x candidates

- Post-compositing Track FX (VEGAS offers both pre- and post-compositing); 3D track motion: not
  planned yet.
- Pitch automation and formant control; a region render that processes only the pitch chunks it
  needs.
- More audio effects on the segment mechanism (compressor, reverb), each with a reference and a
  block-independence test.

## 0.2.0: native VEGAS interoperability foundations (done, partially)

Done: a defensive Wave64 reader for `.veg` files of VEGAS 8 to Pro 12 (by record size, never by
guessing; damaged files refused without touching the open project), an intermediate VEGAS
document, structural import (tracks, events, takes, groups, media and subclips, generated media,
Pan/Crop, fades with their curves, compositing modes and depths, the mapped Video FX, pitch,
markers, the ruler), exact timebase conversion, playback rates and reverse playback, located
media standing in for native paths once per source, an aggregated and navigable compatibility
report, preserved native records for what SandBox cannot render, a render warning listing them,
format 6. Also: the Audio Track FX keyframe pane, nested Grid/Ruler menus, a VEGAS-style bottom
timeline toolbar, Auto Ripple (three modes), Ignore Event Grouping, Bypass All Audio FX, Trim
Start/End, event channel modes, custom frame rates (exact ones), WAV and FLAC renders. Evidence
and limits: [status.md](status.md); format notes: [veg-format.md](veg-format.md).

## 0.2.1: core VEGAS FX compatibility and media processing (done)

Done: Event FX, Pan/Crop and Properties reachable on events inside transitions; logical media
entries with stable identities (replace one entry, the selection or a whole file's group; grouped
and individual Project Media views; Media FX per entry); user-facing playback rate and reverse
(Event Properties, context menu, indicators, multi-event, undo) with source-anchor invariants;
the Time Stretch/Compress tool (Ctrl+drag an edge or the toolbar tool) with Preserve Pitch; ordered
Audio Event FX with Distortion, ExpressFX Distortion and the Pitch Shift plug-in; video Color
Curves, Convolution Kernel, Mirror, Spherize and Bump Map; any decimal frame rate up to 240 fps
with rounded frame boundaries; named OFX keyframes and carried effects kept in native records;
Re-evaluate Native Compatibility; JSON report export; format 7. Evidence and limits:
[status.md](status.md).

## 0.2.x: what is still open from the 0.2.0 and 0.2.1 scopes

- Event envelopes, region import, track envelopes.
- Track context menus as in VEGAS; Window Layouts; the expanded Video Preview toolbar; an
  independent output frame rate in Render As (carried forward from 0.2.0, not started).
- MP3 render (needs the owner's approval of `@mediabunny/mp3-encoder`); WMV and AVI have no
  browser writer and stay listed as unavailable.
- More native effects mapped by identity (each needs a measured parameter correspondence); Custom
  track compositing plug-ins; VEGAS's Time Stretch modes for Pitch Shift's Preserve duration.
- Comparing the 0.2.1 effects and the audio plug-ins with VEGAS renders (none was compared).

## 0.2.x: more Video FX, transitions, generators and audio effects

- Each new component is a definition in `core/components.ts` plus its parameter list, CPU reference,
  GPU shader, presets and a GPU-vs-reference check. Candidates: blur, sharpen, levels, color
  correction, chroma key, mosaic, glow, Deform, Swirl, Radial Pixelate; more wipes; noise and pattern
  generators (Color Curves, Mirror, Spherize, Convolution Kernel and Bump Map came in 0.2.1).
- Audio effects build on the Audio Track FX chain (0.1.4); stateful ones follow the block-independence
  rule in AGENTS.md.

## Later: scripting

- Automation of editing operations (batch edits, generated timelines), run explicitly by the user from
  the application, never from a project file. A `.sbx` file must stay data only.
- Needs a security model (what a script can reach), a sandbox and an API over the immutable project
  model and the history, so every script run is one undo step.

## Later: custom effects

- User-supplied effects (for example shader code) are executable content: they would live outside
  project files, be installed explicitly, and be referenced by id, with a defined fallback when a
  project uses an effect that is not installed.
- Needs validation, resource limits and a review of what a shader can do in WebGL before any work.
