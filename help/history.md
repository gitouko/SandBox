# History

SandBox grew one release at a time, and each one was tested against real projects before the next began. This is the short version of how it got here; the full, maintained record with all the evidence is the [roadmap](https://github.com/gitouko/SandBox/blob/main/docs/roadmap.md) and the [status notes](https://github.com/gitouko/SandBox/blob/main/docs/status.md) in the repository.

## 0.1: the editing core

The 0.1 releases built the editor itself, feature by feature, with older projects always opening and rendering exactly as before.

- **0.1.0 to 0.1.2:** tracks and events, playback and rendering through one shared path, the Pan/Crop window as it still is today, effects and keyframes, text, pitch, Replace Media and looping, numeric fields next to every slider.
- **0.1.3:** the time selection and loop playback, reordering effect chains around Pan/Crop, the organizers with search, favorites and presets, media generators and transitions dropped on cuts.
- **0.1.4:** compositing modes and parent tracks, Track FX and Video Output FX, audio fades, **Live Preview** of changes before they are applied, Project Properties with a musical ruler and grid, snapping options, markers, the metronome, Paste Repeat, External Video Preview, snapshots and Recent Projects.
- **0.1.5:** splits inside fades and crossfades that change nothing you see or hear, a Parametric EQ and Difference Squared, and a big stability pass with random-edit testing.

## 0.2: VEGAS projects and the big effect library

- **0.2.0:** opening VEGAS `.veg` projects, read-only, with a compatibility report; Auto Ripple, Ignore Event Grouping, Bypass All Audio FX, custom frame rates, and WAV and FLAC renders.
- **0.2.1:** media entries you can replace one at a time or in groups, Media FX, playback rate and reverse, the Time Stretch/Compress tool with Preserve Pitch, Audio Event FX, any decimal frame rate up to 240 fps, and Re-evaluate Native Compatibility.
- **0.2.2:** Track Motion and Parent Motion with 2D Shadow and Glow, track envelopes, much fuller track menus, track groups and colors, and user presets.
- **0.2.3:** editable Bézier masks in Pan/Crop, with VEGAS masks applied when importing.
- **0.2.4:** the Master Bus with real meters, nineteen more Video FX, seven Audio FX, custom compositors and the Test Pattern generator.
- **0.2.5:** Picture in Picture with handles on the preview, Chroma Keyer, Levels and other core effects, legacy VEGAS effects recovered, and tempo-synced audio effects.
- **0.2.6:** dozens more Video and Audio FX, keyframed Color Curves, renders with their own size, rate and shape, and closer timing to VEGAS.
- **0.2.7:** 25 transitions and 8 generators in all, regions, takes, velocity envelopes, window layouts, 16, 24 and 32-bit WAV, and the missing plug-ins choice.
- **0.2.8:** media read exactly where VEGAS reads it, so a project rendered into itself again and again (TEOX¹, TEOX², TEOX³) lines up with VEGAS's. It was checked against VEGAS's own renders of three generations of one project.

## 0.3: the public alpha

- **0.3.0** (a launch candidate, never released): Settings & Configurations, the Welcome window, the Help window, layouts for tablets and phones with touch gestures, renders that stream to disk where the browser cannot save to a file, the public homepage, and owner-controlled hosting. It was held back because the editor failed to start from a development setup on Windows and the guide was still empty.
- **0.3.1:** the editor starts reliably again (the Help content no longer breaks the development server, in any folder name), with a startup page that explains a failed start and offers Retry instead of a blank screen. This guide was written, Help works the same in the editor and on the web, reloading for an update can no longer lose unsaved work, the site's addresses for search engines were corrected, and checks now run on both Windows and Linux.

- **0.3.2:** the first update shaped by the community. The effect and track sliders show properly in Firefox; the iPad layout fits better (track headers stay inside their rows, the toolbars wrap instead of hiding buttons, the effect browsers keep room for their lists, windows come back on screen after rotating); **Event Pitch** changes an audio event's own pitch without a keyboard; **Space** can pause or stop and go back to where playback started; effect descriptions can be hidden and any preset applied with a tap; and a file whose video the browser cannot decode (often HEVC) now says exactly which codec and profile, and what was kept.

- **0.3.3:** an urgent fix for editing on an iPad: the timeline toolbar has an **Edit** and a **Selection Tool**. The Selection Tool selects several events without a keyboard, by tapping them, by moving a finger across them or by a range, and the Edit Tool edits them as before. **Color Corrector (Secondary)** now has all of VEGAS's controls, its layout, its six presets and picking on the Video Preview.

Project files were at format 14 from 0.2.8 to 0.3.2. 0.3.3 writes format 15 (for the new Color Corrector (Secondary)), which earlier versions do not open; 0.3.3 opens every earlier format.
