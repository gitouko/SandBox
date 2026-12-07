# SandBox

SandBox is a free, open-source video editor that runs in your browser. It is made for YouTube Poops, YTPMVs and any other creative editing. You don't install anything or create an account. Your media is never uploaded: SandBox reads files straight from your computer and renders on your own machine.

**Status: prototype (0.2.2).** It is a working editor, but some areas are still unfinished; see [Known limitations](#known-limitations). 0.2.2 adds 2D Track Motion and Parent Motion with 2D Shadow and Glow, track volume, pan, composite level and mute envelopes, expanded track menus with Duplicate Track, track groups, display colors, Default Track Properties, switches and pan types, opacity and gain lines on events, persistent user presets, a compact Color Curves editor with an Infrared preset, Gaussian Blur, Linear Blur, Deform and VEGAS's Track Noise Gate, Compressor and EQ, waveforms that follow rate and reverse, the Grouped Project Media commands, and Original Import and Current Compatibility reports for VEGAS projects. 0.2.1 processes Audio Event FX in order (Distortion, ExpressFX Distortion, Pitch Shift and the track effects), adds Color Curves, Convolution Kernel, Mirror, Spherize and Bump Map, Media FX that belong to a media entry, a Time Stretch/Compress tool, playback rate and reverse in Event Properties and the context menu, grouped and individual Project Media views with stable media entries, any decimal frame rate up to 240 fps, carries more of a VEGAS project's effects and can re-evaluate older imports. 0.2.0 imports VEGAS Pro projects (`.veg`, VEGAS 8 to Pro 12 so far) with a compatibility report, plays events at other rates and in reverse, and adds a VEGAS-style timeline toolbar with Auto Ripple, Ignore Event Grouping and Bypass All Audio FX, event channel modes, custom frame rates and WAV/FLAC renders. 0.1.5 makes splits inside transitions seamless, adds a Parametric EQ for audio tracks and the Difference Squared compositing mode, makes deep seeks into long pitched events fast, and keeps every saved project exactly as it was in memory (checked by new random-editing tests). 0.1.4 added track compositing modes with parent/child groups, Track FX, Video Output FX, Audio Track FX (gain and pan), audio fades, live preview of changes before you apply them, musical rulers and grids, markers, a metronome, Paste Repeat, finer snapping control, an external preview window for a second monitor, snapshots, recent projects and renaming. 0.1.3 added an effect chain where Pan/Crop has its own place, an expandable keyframe hierarchy with every parameter animated on its own, organizers for Video FX, Audio FX, Transitions and Media Generators with presets and previews, six transitions, five media generators, a time selection with loop playback, and rendering of the selection only. 0.1.2 added six keyframe curves, animated Video FX, pitch shifting, Replace Media with looping, track dragging, Event Properties and typed values for every number.

## Features

- **VEGAS project import** (File › Import VEGAS Project, or open a `.veg`): tracks, events, takes, groups, trims, playback rates and reverse, Pan/Crop, fades with their curves, compositing modes and parent/child depth, pitch, generated text and solid colors, the Video FX SandBox has, markers and the ruler. Track Motion with 2D Shadow and Glow, track envelopes and the default track plug-ins are carried too. Everything else is kept (including Pan/Crop masks, for a future mask editor) and listed in the **Native Compatibility Report**: the Original Import findings, kept with the project, and the Current Compatibility of the project as you edit it. Locate each missing file once (or any file to use in its place) and every event that uses it keeps its timing and settings. The `.veg` file is only read, never changed.
- **Project Media:** import video (MP4/H.264, WebM/VP9, MOV), audio (MP3, WAV, AAC, Opus, FLAC) and images (PNG, JPEG, WebP), with thumbnails and stream details.
- **Multitrack timeline:** as many video and audio tracks as you need, with mute, solo and track volume or opacity. Split (`S`), trim, move between tracks, copy/paste, Paste Repeat (`Ctrl+B`), duplicate, group/ungroup, zoom and scroll bars, undo/redo. Select with click, Shift-click (a range from the last click), Ctrl+Shift-click, a rectangle dragged from empty space, or `Ctrl+A`; `Esc` clears.
- **Compositing:** each video track combines with the tracks below by one of 15 modes (Source Alpha, Cut, Multiply (Mask), Darken, Burn, Add, Screen, Lighten, Dodge, Overlay, Hard Light, Soft Light, Difference, Difference Squared, Subtract); hover a mode to preview it. Make a track a compositing child of the one above to build groups, each with its own parent composite mode.
- **Track FX and Video Output FX:** Video FX on a whole track (before it composites) or on the finished picture, animatable like Event FX. Audio tracks get Gain, Stereo Pan/Balance, a four-band Parametric EQ, Distortion, ExpressFX Distortion, and VEGAS's Track Noise Gate, Track Compressor and Track EQ.
- **Snapping, grid and markers:** Quantize to Frames (`Alt+F8`), snapping (`F8`) to the grid (`Ctrl+F8`), markers (`Shift+F8`) and events (`Ctrl+Shift+F8`); hold Shift while dragging to invert it. Rulers in time, frames, samples, SMPTE drop frame or measures and beats with a tempo and meter, a musical grid, and a metronome during playback. Press `M` to drop a marker (also while playing), double-click it to name it, `Ctrl+Left/Right` to jump between markers.
- **Linked audio and video:** a video with sound creates a linked pair of events that edit together. **Ignore Event Grouping** (`Ctrl+Shift+U`) lets you edit one of them alone without ungrouping.
- **Timeline toolbar** along the bottom, as in VEGAS: transport, Delete, Trim Start/End (`Alt+[`/`Alt+]`), Split, markers, snapping, automatic crossfades, **Auto Ripple** (`Ctrl+L`; affected tracks, with markers, or all tracks), Ignore Event Grouping, **Bypass All Audio FX**, and typed cursor and selection times.
- **Automatic crossfades:** overlap two events on a track to crossfade them (a dissolve unless you choose another transition, equal-power audio). The toolbar toggle decides for overlaps you create from then on; existing crossfades stay as they are.
- **Audio fades:** drag the top corner of an audio event to fade it in or out, with any of the five curves.
- **Seamless splits:** splitting an event anywhere, even inside a crossfade or a fade, changes nothing you see or hear; the halves keep sharing the transition until you move one away.
- **Transitions:** Dissolve, Linear Wipe, Clock Wipe, Iris, Push and Slide, with their own settings and curve. Drop one on a crossfade, on a cut (it becomes an overlap, as far as the media allows, and linked audio follows) or on an event's edge (a fade in or out against what is below). Double-click its badge to change the kind, settings or duration.
- **Media generators:** Titles & Text, Solid Color, Color Gradient (linear or radial), Checkerboard and Shapes, placed and animated like any other picture.
- **Organizers:** Video FX, Audio FX, Transitions and Media Generators tabs with search, categories, favorites, presets with previews and descriptions; apply by double-click or by dragging onto the timeline.
- **Pan/Crop:** position, scale, rotate, crop and flip each event in a resizable Pan/Crop workspace (zoom, pan, eight resize handles, a rotation handle, snapping, axis constraints) or by dragging directly in the preview.
- **Keyframes:** Linear, Fast, Slow, Smooth, Sharp and Hold curves, in a keyframe hierarchy like VEGAS's: a row per chain item that expands into its parameters and their components, each with its keys, its curve and a typed value. Scroll and zoom down to single frames; multi-select, drag, copy/paste, typed times; every parameter can be animated on its own. Splitting an animated event gives the new half its own starting keyframes without changing the motion.
- **Video FX:** HSL Adjust, Invert, Vignette, Color Curves (a compact one-graph editor with channels; Infrared preset), Convolution Kernel, Mirror, Spherize, Bump Map, Gaussian Blur, Linear Blur and Deform, in any order per event, before or after Pan/Crop (drag them in the chain, or Alt+Left/Right), with bypass and reset, static or animated. Adding an effect to a selection gives every selected video event its own copy.
- **Pitch:** transpose audio events by semitones and cents (±2 octaves) without changing their length: `=`/`-` a semitone, with Shift an octave, with Ctrl a cent; Ctrl+Shift resets. Each selected event moves from its own pitch. The Pitch Shift presets in the Audio FX tab set the same pitch.
- **Time selection:** drag on the ruler to select a range (drag its edges to change it, or type exact times), press `Q` to loop playback over it, and render only the selection.
- **Replace Media:** swap the file behind every event that uses it, keeping timing, offsets, Pan/Crop, effects and pitch; a shorter file can loop.
- **Event Properties** (`Alt+Enter`): exact position, length, source start, opacity, gain, pitch, audio fades and channels (Both, Left Only, Right Only, Combine, Swap; also in the event's right-click menu). Every number in SandBox can be typed.
- **Live preview:** changes in Event Properties, transition properties, Project Properties and Paste Repeat are shown (and heard) before you apply them; Apply makes them one undo step, Cancel discards them. Turn it off in Options › Live Preview.
- **Project Properties** (`Alt+Enter` with nothing selected): Video (size, frame rate — listed or a custom fraction up to 240 fps — rendering quality, frame blending), Audio (sample rate) and Ruler (format, tempo, meter, grid) tabs.
- **Tracks:** drag a track header to reorder tracks. Right-click a header for the Video or Audio track menu: Rename (`F2`), Insert, **Duplicate Track** (an independent copy), Delete, Move, Track FX, compositing modes, **envelopes**, **switches** (Mute, Solo, Invert Phase), **Pan Type** (Balance 0/−3/−6 dB, Constant Power, Add Channels), **Set Default Track Properties**, **Track Group** (named, collapsible; organization only) and **Track Display Color**. Audio tracks have a typed pan control.
- **Track automation:** volume, pan, composite level and mute envelopes drawn on the track: double-click to add a point, drag it (Alt keeps its time), double-click a point to type its time and value, right-click for curves, reset, hide or remove. The track's own volume, pan and level act as trims.
- **Track Motion and Parent Motion:** move, size, rotate and flip a whole track's picture (or a compositing group's) in a Track Motion window with a workspace, typed fields, keyframes, and **2D Shadow** and **2D Glow** with their own keyframes.
- **Opacity and gain lines:** drag the line at the top of an event's body to change its opacity (video) or gain (audio, in dB); double-click it to reset.
- **User presets:** save your settings of any Video FX, Audio FX, Track Motion box, 2D Shadow or 2D Glow as a named preset (factory presets are protected); they appear in the organizers, can be dragged onto events, renamed, deleted, backed up and restored, and stay after you close the site.
- **Playback:** audio-clocked preview with synchronized sound, frame stepping and scrubbing. **External Video Preview** shows the picture in its own window for a second display; **Copy/Save Snapshot** captures the current frame at project size (PNG with transparency, or JPEG).
- **Projects:** `.sbx` project files, File › Recent Projects, Rename Project, automatic local autosave with recovery after a reload, and relinking of moved or renamed media (checked by content, so a different file is never linked by mistake).
- **Render:** MP4 (H.264 with AAC, or Opus where the browser has no AAC encoder), or audio only as WAV (16-bit PCM) or FLAC (where the browser can encode it), written directly to disk. MP3, WMV and AVI are listed but unavailable (see Known limitations). A render that fails or is canceled leaves the chosen file as it was.

## Using SandBox

Use a current **Chrome or Edge** on a desktop computer. SandBox needs WebCodecs, WebGL 2 and AudioWorklet, which these browsers provide. Firefox and Safari are not supported yet.

1. Drag files into **Project Media** (or click **Import Media…**), then drag them onto the timeline.
2. Press **Space** to play. Click the ruler to move the cursor and **S** to split there.
3. Double-click a video event to open **Event FX** (Pan/Crop, effects and generated media). Resize the window from its edges or maximize it from its title bar. Drag an effect or preset from the **Video FX** tab onto an event, or a transition from the **Transitions** tab onto a crossfade, cut or edge. Tick **Animate** on an effect, or a parameter's toggle in the keyframe rows, to keyframe it; add keyframes with **Add** or by changing a value at another time.
4. Select audio events and press `=` or `-` to change their pitch (or use the Edit menu or Event Properties, `Alt+Enter`).
5. Use **File → Save** to keep a `.sbx` project. It references your media files rather than copying them, so keep those files. If you move them, use **File → Locate Missing Media…** to reconnect.
6. Right-click media in **Project Media** to replace it with another file or make it loop. Click **Render** to produce a video file; with a time selection you can render just that part.

Press **?** in the app to see all keyboard shortcuts.

SandBox loads only its own files from where it is served; the pitch shifter is a small WebAssembly file among them.

Autosave lives in your browser's storage. The browser can clear that storage, so treat autosave as a safety net, not a backup, and save `.sbx` files for anything you want to keep.

## Running from source

You need [Node.js](https://nodejs.org/) 22.18 or newer (24 LTS recommended).

```sh
npm install        # installs the exact versions in package-lock.json
npm run dev        # starts the editor at http://localhost:5173
npm test           # unit tests (Node's built-in test runner)
npm run check      # type-check the app and the tests
npm run build      # type-check, then build the static site into dist/
```

The `dist/` folder is a static website. Any HTTPS host (or `localhost`) can serve it; it needs no server-side processing. The pitch shifter `src/audio/stretch/stretch.wasm` is committed; rebuilding it is only needed when its sources change (see [third_party/README.md](third_party/README.md)).

With `npm run dev` running, open `/tests/browser/effects.html` to compare your GPU's effect rendering against the reference math, and `/tests/browser/export.html` (after generating the test media with `tests/e2e/make_media.sh`) to run the render success, failure and cancel checks in your browser.

## Known limitations

- The prototype targets desktop Chrome and Edge. Touch and mobile layouts are not designed yet.
- Projects saved by 0.2.2 use project format 8, which older versions refuse to open (they say so); 0.2.2 opens older projects and asks before saving over them.
- VEGAS import is partial: the mapped native effects are HSL Adjust, Invert, Color Curves, Convolution Kernel, Mirror, Spherize, Bump Map, Gaussian Blur, Linear Blur (and a VEGAS 8 plug-in read as Linear Blur, inferred), Distortion, ExpressFX Distortion, Pitch Shift, Track Noise Gate, Track Compressor and Track EQ; Track Motion (2D, with Shadow and Glow) and track volume, pan, level and mute envelopes are carried. The legacy Deform and other plug-ins, event envelopes, Pan/Crop masks (kept for later), 3D motion, Custom compositing and regions are kept and reported, not rendered. Only projects from VEGAS 8 to Pro 12 have been examined. Nothing has been compared with VEGAS renders yet; the processing is SandBox's own.
- MP3 renders need an encoder extension that is not installed; WMV and AVI cannot be written in the browser.
- Pitch shifting uses a phase vocoder: very short or percussive sounds smear somewhat, sounds lose up to about 1–2 dB, and very low notes shifted far can be up to about 10 cents off. Pitched events longer than 8 s are processed in 8 s pieces starting where you play, so a deep seek waits about as long as a short event does; the pieces are joined with 30 ms crossfades (export always waits for every piece). Pitch is per event (no pitch automation or formant control yet).
- Keyframe curves are the six presets; there are no hand-drawn Bézier handles or motion paths (curve parameters such as Color Curves and Distortion's level curves have points and handles but are not animated).
- Compositing is 2D only (no 3D track motion), and Track FX apply before compositing only. Pitch Shift is an Audio Event FX only. There is no mask editor yet, no track meters and no event envelopes.
- The External Video Preview is a browser window: putting it full screen on another display needs a click in it, and choosing the display needs a browser that offers the Window Management API (Chrome and Edge do).
- Decoded audio is cached in about 3 minutes of chunks; audio that is playing is never evicted, so very many simultaneous long sources use more memory rather than dropping sound.
- Edits made during playback reach the sound after about 0.4 s (the mixing lead).
- No performance figures have been measured on real GPU hardware yet; see [docs/status.md](docs/status.md) for the checks to run.

## License

SandBox is licensed under the [GNU General Public License v3.0 or later](LICENSE). Third-party components and references are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
