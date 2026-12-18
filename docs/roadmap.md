# Roadmap

Updated at the 0.3.0 release candidate (2026-12-18). Items past 0.1.4 are directions, not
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
   **Mandatory checkpoint before launch (owner's rule, 0.2.6): the final logo.** Before public launch,
   obtain the owner's final SandBox logo, put it in every place that shows one (the page's icon, the
   header, the About dialog, the README, the release), and have the owner approve how it looks there.
   Until then the present mark is a placeholder; nobody else designs or invents the logo, and the
   launch waits for it.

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

## 0.2.2: advanced track processing and legacy compatibility (done)

Done: Grouped Project Media with the entries' commands; waveforms of retimed, reversed and looped
audio from the source clock; source-end marks; 2D Track Motion and Parent Motion with 2D Shadow and
2D Glow (window, workspace, lanes, keyframes, presets), native Track Motion records; Re-evaluate as a
previewed proposal (Cancel restores); persistent user presets for Video FX, Audio FX and Track
Motion (organizers, rename, overwrite with confirmation, delete, backup); the Infrared Color Curves
preset and a compact Color Curves editor; event opacity and gain lines; expanded Video and Audio
track context menus, F2 rename, Duplicate Track, organizational track groups, display colors,
Default Track Properties, track switches (Mute, Solo, Invert Phase), Audio Pan Type and a static
pan control; track volume, pan, composite level and mute envelopes (native ones mapped); Gaussian
Blur, Linear Blur and Deform; Track Noise Gate, Track Compressor and Track EQ (VEGAS's default track
plug-ins carried); Convolution Kernel and Spherize parts animated separately; native mask data
kept; the Original Import and Current Compatibility reports; format 8. Evidence and limits:
[status.md](status.md).

## 0.2.3: advanced masking, animation and native compatibility recovery (done)

Done: track display colours recolour whole events (body, label bar, text, waveform; every zoom);
editable Bézier Pan/Crop masks (pen, normal edit, add/remove anchor, smooth/corner/split tangents,
rectangle and ellipse, several paths, positive/negative/disabled, opacity, feathering in/out/both,
anti-aliasing, move/scale/rotate, typed fields, Apply to FX, Live Preview) with their own keyframe
lane; GPU mask rendering with a CPU reference; native masks applied at import (lossless 64-bit ids
and times) and recovered by Re-evaluate for older projects; coherent native records when effects
are copied, split or pasted; the current report says how a sampled count is known; VegTips names
for legacy plug-ins; a read-only VEGAS inventory script (`tools/vegas/`); format 9. Evidence and
limits: [status.md](status.md).

## 0.2.4: broad VEGAS compatibility expansion and master audio processing (done)

Done: a stereo Master Bus (independent or linked faders −∞ … +12 dB with typed dB values, mute,
Master FX with chain bypass, Pre/Post FX faders, volume automation, real sample-peak meters with
hold and an overload lamp, playback-only Mono, Dim and metronome); stateful audio with declared
histories, segment pre-roll and tails (region renders equal full renders); seven audio effects
(Reverb, Smooth/Enhance, Chorus, Vibrato, ExpressFX Delay, Chorus, Flange/Wah-Wah); nineteen video
effects (Swirl, Gradient Map, Light Rays, Soft Contrast, Threshold, Wave, Cookie Cutter, Radial
Pixelate, TV Simulator, Pinch/Punch, Unsharp Mask, Pixelate, Glow, Film Effects, Secondary Color
Corrector, Sepia, Starburst, Lens Flare, Border); a Test Pattern generator; custom compositors
(Displacement Map, Height Map, Bump Map) as the track's Custom compositing mode; Video Preview
statistics, guides, comparison and fullscreen; the timeline zoom toolbar; Flippy's custom
compositor as Difference; nine OFX, one legacy and seven DirectX native mappings; host-correlated
identities (Newsprint inferred); the inventory script's version 2; format 10. Evidence and limits:
[status.md](status.md).

## 0.2.5: legacy FX compatibility recovery and modern VEGAS editing (done)

Done: the legacy Deform record's layout from a controlled project, its keyframes, and a Deform drawn
like VEGAS's render of it; the settings of nine more legacy effects (inferred); VEGAS's OFX Picture in
Picture, Starburst and Solid Color with its own picture size; the native Master Bus faders; one native
curve enumeration; twelve Video FX (Picture in Picture with handles on the preview, Newsprint, Crop,
Levels, Brightness and Contrast, Color Corrector, Chroma Keyer, Channel Blend, Black and White, Chroma
Blur, Sharpen, Radial Blur) and five corrected ones as new kinds; four Audio FX (Amplitude Modulation,
Simple Delay, Parametric EQ with its response drawn, Gapper/Snipper); tempo sync; audio track meters;
a processing summary in the reports; cheaper wide blurs, Reverb and seeks; format 11. Evidence and
limits: [status.md](status.md).

## 0.2.6: VEGAS processing completion and native render fidelity (done)

Done: the native source clock of rated events, loops by the picture's length, AAC's start, events a few
microseconds off their frame, velocity envelopes, Smart resample, replacement framing without Maintain
aspect ratio, video levels of older projects; keyframed Color Curves; 25 core and 5 advanced Video FX
(72 in all) and 17 corrected ones; 31 Audio FX (51 in all), with Pitch Shift's Preserve duration and Time
Stretch built as VEGAS builds them; renders with their own size, rate and shape and saved setups;
Re-evaluate corrects what earlier versions imported; two projects and TV Simulator compared frame by frame
with VEGAS's renders; format 12. Evidence and limits: [status.md](status.md).

## 0.2.7: native render fidelity, transitions and generator expansion (done)

Done: framing as VEGAS's (Adjust source media, replaced media with and without Maintain aspect ratio,
pixel edges, Pan/Crop rotation centres, smoothness and fill); Track FX after the Composite point;
missing plug-ins left out (policy A) or ending the chain (policy B, per project, never automatic);
sound against VEGAS (whole-sample loops; ExpressFX Distortion, Chorus, ExpressFX Chorus and Flange
corrected as new kinds); 19 transitions (25 in all) with presets, drawn progress and native mapping;
Noise Texture, Credit Roll, multi-point Color Gradient, fuller Titles & Text (8 generators); Scene
Rotation and Dual Fish Eye Stitching (74 Video FX); regions, takes, the velocity line on events,
window layouts; WAV 16/24/32-bit float; Re-evaluate's 0.2.7 parts; reference comparisons on all five
owner projects; format 13. Evidence and limits: [status.md](status.md).

## 0.3.0: official launch and public alpha (release candidate; awaiting the owner's acceptance)

Settings & Configurations (every preference in one searchable window, any accent color, touch-sized
controls, profiles, backups), safe persistence (preferences read before the workspace, autosave per
tab, storage failures reported), the owner's logo everywhere, the Welcome window, the Help window and
public help pages (the guide written by the owner; a generated reference), browser capability
measurement, responsive and touch layouts, renders streamed to disk where no save picker exists, the
public homepage, and owner-controlled Cloudflare Pages hosting with preview, go-live, maintenance and
rollback. No engine changes. Details and evidence: [status.md](status.md); publishing:
[release.md](release.md).

**Logo checkpoint:** the owner's final logo is now in the page icon, the header, the Welcome window,
the About dialog, the homepage, help pages and the README; the owner's acceptance of how it renders
there is part of 0.3.0's acceptance.

## After launch: 0.3.1 and later

Community feedback first: data integrity, stability, accessibility, performance and compatibility
on the devices people actually use; then the items below as the owner decides.

## 0.2.8: VEGAS source timing fidelity and final prototype stabilization (accepted by the owner, 2026-12-18)

The owner's specification replaced the proposal below: no new features, one essential correction. A
VEGAS project whose media is replaced by a render of itself, again and again (TEOX, TEOX², …), reads
its media where VEGAS reads it: MP4 renders state where their AAC sound starts (2112 samples, an edit
list), picture places a fraction of a microsecond before a frame show that frame, subclips do not repeat
looping media; Re-evaluate offers the corrections to earlier imports; format 14. Evidence, the checks
and what still needs the owner's VEGAS: [status.md](status.md). The items below were not taken up in
0.2.8; where they go is the owner's decision.

## Proposed 0.2.8 (not taken up)

In order of value (details in [status.md](status.md), "Inventory for 0.2.8"). A proposal: each item needs
the owner's specification.

1. **Fidelity still open:** Starburst (VEGAS's is a convolution with a star kernel), Radial Pixelate's
   mapping, TV Simulator's Bad Sync, the localized differences left in New MAD VEG 3 Remake and TEOX,
   scan's 214 legacy Linear Blurs (verify), Film Effects' particles against a render, effect keyframes
   landing on the frame VEGAS rounds to, the fade after pitch shifting (scan).
2. **Transitions against VEGAS:** one render per transition kind, then corrections.
3. **NewBlue's legacy plug-ins:** a controlled project per plug-in with VEGAS's render, then their layouts.
4. **Master FX, master automation, undersampling** from `.veg` files, once a sample has them.
5. **Rendering:** MP3 (needs the owner's approval of `@mediabunny/mp3-encoder`), a render queue;
   FLAC where the browser has no encoder.
6. **Workflows:** busses and a mixing console, 3D Track Motion, Smart Zoom, Video Stabilization's analysis.
7. **Real-hardware performance** on the owner's RTX 4070.
8. **Logo checkpoint** (below).

## Logo checkpoint

Unchanged from 0.2.6 (see "Release strategy" above): before public launch, the owner's final logo.
The present mark is still the placeholder; no replacement logo was invented in 0.2.7.

## 0.2.x: what is still open from the 0.2.0–0.2.3 scopes

- Busses and a mixing console (transition progress envelopes, the velocity line, regions and Window Layouts came in 0.2.7).
- MP3 render (needs the owner's approval of `@mediabunny/mp3-encoder`); WMV and AVI have no
  browser writer and stay listed as unavailable.
- More native effects mapped by identity (each needs a measured parameter correspondence): NewBlue's
  legacy plug-ins, the legacy Displacement Map and Height Map compositors, Newsprint types other than
  the one seen; the native track pan type.
- Comparing masks, Track Motion, the envelopes other than velocity and the audio plug-ins with VEGAS
  renders (the owner's VEGAS is needed).

## 0.2.x: more Video FX, transitions, generators and audio effects

- Each new component is a definition in `core/components.ts` plus its parameter list, CPU reference,
  GPU shader, presets and a GPU-vs-reference check. Candidates: more wipes; noise generators (Color Curves, Mirror, Spherize,
  Convolution Kernel and Bump Map came in 0.2.1; Gaussian Blur, Linear Blur and Deform in 0.2.2;
  nineteen more, Test Pattern and three compositors in 0.2.4; twelve more in 0.2.5; thirty in 0.2.6).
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
