# SandBox

SandBox is a free, open-source video editor that runs in your browser. It is made for YouTube Poops, YTPMVs and any other creative editing. You don't install anything or create an account. Your media is never uploaded: SandBox reads files straight from your computer and renders on your own machine.

**Status: prototype (0.2.8).** It is a working editor, but some areas are still unfinished; see [Known limitations](#known-limitations).

**New in 0.2.8:** a stabilization release, with no new features. A VEGAS project whose media you replace with a render of that same project, again and again, now reads its pictures and sound where VEGAS reads them:

- MP4 renders state where their sound starts, so a render put back in as media is read from its first sample. Renders made by 0.2.7 do not say so: set *Sound starts at sample* to 0 in their Media Properties, or render them again.
- Pictures whose place in their media lies a fraction of a microsecond before a frame show that frame, as in VEGAS.
- Subclips don't loop: past the end of a shorter replacement they show and play nothing, as in VEGAS.
- Re-evaluate Native Compatibility offers the first two corrections, and the subclip one with the project's `.veg`, for projects that earlier versions imported. Projects are saved in format 14.

**New in 0.2.7:**

- **VEGAS projects match VEGAS's renders more closely**, checked frame by frame and second by second on five projects: media whose shape nearly matches fill the frame as in VEGAS, replaced media keep VEGAS's framing, Track FX after the Composite point work on what lies below, loops repeat by whole samples, and ExpressFX Distortion, Chorus, ExpressFX Chorus and Flange were corrected. Older projects keep what they showed until you ask Re-evaluate for the corrections.
- **25 transitions** (19 new: Barn Door, Venetian Blinds, Star Wipe, Squeeze, Split, Swap, Zoom, Spiral, Flash, Cross Effect, Portals, the four 3D ones, Page Loop, Page Peel, Page Roll, Gradient Wipe), with factory and your own presets and a progress curve you can draw. VEGAS projects bring theirs.
- **Generators:** Noise Texture, Credit Roll, Color Gradient with many points, and Titles & Text with outline, shadow, tracking, placement and animation.
- **Scene Rotation and Dual Fish Eye Stitching** (74 Video FX).
- **Regions, alternative takes, the velocity line on events and window layouts.**
- **Missing plug-ins:** leave them out (the default) or end an event's chain there as VEGAS does, per project.
- **WAV renders at 16-bit, 24-bit or 32-bit floating point.**

**New in 0.2.6:**

- **VEGAS projects look and sound much closer to VEGAS's own renders.** Events with a playback rate start at the right place in their media, loops repeat as VEGAS's do, velocity envelopes play, and the effects of older projects work on video levels as VEGAS's do. Two whole projects were compared frame by frame with VEGAS Pro 18's renders.
- **72 Video FX and 51 Audio FX**, among them Looks, LUT Filter, Color Grading, Color Match, Mesh Warp, Bézier Masking, Denoise, Lens Correction, Timecode, Time Stretch, Graphic and Multi-Band Dynamics, Studio Reverb and Vocal Strip. Seventeen earlier effects were corrected; older projects keep the version they were made with until you ask for the current one.
- **Color Curves can be animated.**
- **Render As** has its own size, frame rate, shape and bit rate, and keeps your output setups.
- **Re-evaluate Native Compatibility** corrects VEGAS projects that earlier versions of SandBox imported.

What each version changed, with the evidence, is in [docs/status.md](docs/status.md) and [docs/roadmap.md](docs/roadmap.md).

## Features

- **VEGAS project import** (File › Import VEGAS Project, or open a `.veg`): tracks, events, takes, groups, trims, playback rates, velocity envelopes and reverse, Pan/Crop, fades with their curves, compositing modes and parent/child depth, pitch, generated text and solid colors, the Video FX SandBox has, markers and the ruler. Track Motion with 2D Shadow and Glow, track envelopes and the default track plug-ins are carried too. Pan/Crop masks are applied and editable. Everything else is kept and listed in the **Native Compatibility Report**: the Original Import findings, kept with the project, and the Current Compatibility of the project as you edit it. **Re-evaluate Native Compatibility** brings a project imported by an earlier version up to date, part by part, as one undo step. Locate each missing file once (or any file to use in its place) and every event that uses it keeps its timing and settings. The `.veg` file is only read, never changed.
- **Project Media:** import video (MP4/H.264, WebM/VP9, MOV), audio (MP3, WAV, AAC, Opus, FLAC) and images (PNG, JPEG, WebP), with thumbnails and stream details.
- **Multitrack timeline:** as many video and audio tracks as you need, with mute, solo and track volume or opacity. Split (`S`), trim, move between tracks, copy/paste, Paste Repeat (`Ctrl+B`), duplicate, group/ungroup, zoom and scroll bars, undo/redo. Select with click, Shift-click (a range from the last click), Ctrl+Shift-click, a rectangle dragged from empty space, or `Ctrl+A`; `Esc` clears.
- **Compositing:** each video track combines with the tracks below by one of 15 modes (Source Alpha, Cut, Multiply (Mask), Darken, Burn, Add, Screen, Lighten, Dodge, Overlay, Hard Light, Soft Light, Difference, Difference Squared, Subtract); hover a mode to preview it. Make a track a compositing child of the one above to build groups, each with its own parent composite mode. **Custom compositing** (from the same menu, or the Compositors tab): **Displacement Map** moves what is below by the track's picture, **Height Map** bends it as if seen through a surface shaped by the picture, and **Bump Map** lights it by the picture's bumps; on a parent track they act on its group. They have presets, keyframes and bypass.
- **Track FX and Video Output FX:** Video FX on a whole track (before it composites) or on the finished picture, animatable like Event FX. Audio tracks get every Audio FX that does not change the sound's timing.
- **Snapping, grid and markers:** Quantize to Frames (`Alt+F8`), snapping (`F8`) to the grid (`Ctrl+F8`), markers (`Shift+F8`) and events (`Ctrl+Shift+F8`); hold Shift while dragging to invert it. Rulers in time, frames, samples, SMPTE drop frame or measures and beats with a tempo and meter, a musical grid, and a metronome during playback. Press `M` to drop a marker (also while playing), double-click it to name it, `Ctrl+Left/Right` to jump between markers.
- **Linked audio and video:** a video with sound creates a linked pair of events that edit together. **Ignore Event Grouping** (`Ctrl+Shift+U`) lets you edit one of them alone without ungrouping.
- **Timeline toolbar** along the bottom, as in VEGAS: transport, Delete, Trim Start/End (`Alt+[`/`Alt+]`), Split, markers, snapping, automatic crossfades, **Auto Ripple** (`Ctrl+L`; affected tracks, with markers, or all tracks), Ignore Event Grouping, **Bypass All Audio FX**, and typed cursor and selection times.
- **Automatic crossfades:** overlap two events on a track to crossfade them (a dissolve unless you choose another transition, equal-power audio). The toolbar toggle decides for overlaps you create from then on; existing crossfades stay as they are.
- **Audio fades:** drag the top corner of an audio event to fade it in or out, with any of the five curves.
- **Seamless splits:** splitting an event anywhere, even inside a crossfade or a fade, changes nothing you see or hear; the halves keep sharing the transition until you move one away.
- **Transitions:** Dissolve, Linear Wipe, Clock Wipe, Iris, Push and Slide, with their own settings and curve. Drop one on a crossfade, on a cut (it becomes an overlap, as far as the media allows, and linked audio follows) or on an event's edge (a fade in or out against what is below). Double-click its badge to change the kind, settings or duration.
- **Media generators:** Titles & Text, Solid Color, Color Gradient (linear or radial), Checkerboard, Shapes and **Test Pattern** (SMPTE and color bars, porches, ramp, gradient), placed and animated like any other picture.
- **Master Bus** (View › Master Bus): left and right faders (linked or not, −∞ to +12 dB, typed in dB), mute, **Master FX** with a chain bypass, faders before or after the Master FX, master volume automation, and sample-peak meters with peak hold and an overload lamp. **Mono** and **Dim** change only what you hear, never the render.
- **Audio track meters** (View › Audio Track Meters): left and right sample peaks of what each audio track sends to the Master Bus, with peak hold and an overload lamp; click one to reset it.
- **Audio FX (51):** levels and tone (Gain, Stereo Pan/Balance, 4-Band, Parametric, Paragraphic and Graphic EQ, Resonant Filter, DeEsser, Vocal Strip), dynamics (Track Noise Gate and Compressor, Graphic and Multi-Band Dynamics, Wave Hammer Surround, Studio Gate, Compressor and Limiter), space (Reverb, Studio Reverb, Simple, Multi-Tap and Stereo Delay), movement (Chorus, Flange/Wah-Wah, Phaser, Tremolo/Pan, Amplitude Modulation, Vibrato), character (Distortion, Tube Stage, Dither, Gapper/Snipper, Stutter), Audio Restoration, the ExpressFX family, and Pitch Shift and Time Stretch with VEGAS's modes. On events, tracks or the master; the ones that change time on events only. VEGAS's factory presets are included. Chorus, Amplitude Modulation and Simple Delay can follow the project's tempo. Echoes and reverb tails continue past an event on tracks and the master, and a rendered region sounds exactly like the same part of the whole render.
- **Organizers:** Video FX, Audio FX, Transitions and Media Generators tabs with search, categories, favorites, presets with previews and descriptions; apply by double-click or by dragging onto the timeline.
- **Pan/Crop:** position, scale, rotate, crop and flip each event in a resizable Pan/Crop workspace (zoom, pan, eight resize handles, a rotation handle, snapping, axis constraints) or by dragging directly in the preview.
- **Masks:** the Pan/Crop window's **Mask** mode draws Bézier masks on an event: pen, normal edit, add/remove anchor, tangent and transform tools, rectangle and ellipse; several paths, each positive, negative or disabled, with opacity, feathering (in, out or both), anti-aliasing and typed values; **Apply to FX** limits the effects after Pan/Crop to the mask instead of cutting the picture. Masks animate on their own keyframe lane.
- **Keyframes:** Linear, Fast, Slow, Smooth, Sharp and Hold curves, in a keyframe hierarchy like VEGAS's: a row per chain item that expands into its parameters and their components, each with its keys, its curve and a typed value. Scroll and zoom down to single frames; multi-select, drag, copy/paste, typed times; every parameter can be animated on its own. Splitting an animated event gives the new half its own starting keyframes without changing the motion.
- **Video FX (72):** color (HSL Adjust, Color Curves, Color Corrector, Color Grading, Color Match, White Balance, Looks, LUT Filter for `.cube` files, Levels, Chroma Keyer and more), blur and detail (Gaussian, Quick, Linear, Radial and Chroma Blur, Defocus, Median, Denoise, Sharpen, Unsharp Mask), shape (Deform, Mesh Warp, Lens Correction, Tiny Planet, Picture in Picture, Swirl, Pinch/Punch, Spherize, Wave, Crop), light (Glow, Glint, Rays, Light Rays, Starburst, Lens Flare), style (TV Simulator, Film Effects, Film Grain, Newsprint, Pixelate, Cookie Cutter, Border) and tools (Bézier Masking, Mask Generator, Timecode, Broadcast Colors, Flicker Control, Black Bar Fill). In any order per event, before or after Pan/Crop (drag them in the chain, or Alt+Left/Right), with bypass and reset, static or animated. Adding an effect to a selection gives every selected video event its own copy. Where an effect was corrected, projects made before keep the version they were made with until you choose **Use the current version** in its settings.
- **Color Curves** has one compact graph with a tab per channel and an Infrared preset; each channel's curve can have keyframes, and the points move between them.
- **Velocity:** a row in the Event FX window's keyframe view changes how fast an event's picture runs over time, from backward through standing still to three times as fast, without moving the event.
- **Picture in Picture on the preview:** while its settings are open, drag the picture to move it, a corner to size it, the round handle to turn it (Shift: 15° steps, or along one axis), a side in Fixed Parallelogram, or each corner alone in Free Form. Esc gives the drag up; each drag is one undo step; the handles are never in a snapshot or a render.
- **Pitch:** transpose audio events by semitones and cents (±2 octaves) without changing their length: `=`/`-` a semitone, with Shift an octave, with Ctrl a cent; Ctrl+Shift resets. Each selected event moves from its own pitch. The Pitch Shift presets in the Audio FX tab set the same pitch.
- **Time selection:** drag on the ruler to select a range (drag its edges to change it, or type exact times), press `Q` to loop playback over it, and render only the selection.
- **Replace Media:** swap the file behind every event that uses it, keeping timing, offsets, Pan/Crop, effects and pitch; a shorter file can loop.
- **Event Properties** (`Alt+Enter`): exact position, length, source start, opacity, gain, pitch, audio fades and channels (Both, Left Only, Right Only, Combine, Swap; also in the event's right-click menu). Every number in SandBox can be typed.
- **Live preview:** changes in Event Properties, transition properties, Project Properties and Paste Repeat are shown (and heard) before you apply them; Apply makes them one undo step, Cancel discards them. Turn it off in Options › Live Preview.
- **Project Properties** (`Alt+Enter` with nothing selected): Video (size, frame rate — listed or a custom fraction up to 240 fps — rendering quality, frame blending, video levels), Audio (sample rate) and Ruler (format, tempo, meter, grid) tabs.
- **Tracks:** drag a track header to reorder tracks. Right-click a header for the Video or Audio track menu: Rename (`F2`), Insert, **Duplicate Track** (an independent copy), Delete, Move, Track FX, compositing modes, **envelopes**, **switches** (Mute, Solo, Invert Phase), **Pan Type** (Balance 0/−3/−6 dB, Constant Power, Add Channels), **Set Default Track Properties**, **Track Group** (named, collapsible; organization only) and **Track Display Color**. Audio tracks have a typed pan control.
- **Track automation:** volume, pan, composite level and mute envelopes drawn on the track: double-click to add a point, drag it (Alt keeps its time), double-click a point to type its time and value, right-click for curves, reset, hide or remove. The track's own volume, pan and level act as trims.
- **Track Motion and Parent Motion:** move, size, rotate and flip a whole track's picture (or a compositing group's) in a Track Motion window with a workspace, typed fields, keyframes, and **2D Shadow** and **2D Glow** with their own keyframes.
- **Opacity and gain lines:** drag the line at the top of an event's body to change its opacity (video) or gain (audio, in dB); double-click it to reset.
- **User presets:** save your settings of any Video FX, Audio FX, Track Motion box, 2D Shadow or 2D Glow as a named preset (factory presets are protected); they appear in the organizers, can be dragged onto events, renamed, deleted, backed up and restored, and stay after you close the site.
- **Playback:** audio-clocked preview with synchronized sound, frame stepping and scrubbing. The preview's status bar shows the project, preview and display sizes, the frame and the measured update rate; a grid, safe areas, a before/after comparison of the Video Output FX and full screen are one click away (none of them is ever rendered). **External Video Preview** shows the picture in its own window for a second display; **Copy/Save Snapshot** captures the current frame at project size (PNG with transparency, or JPEG).
- **Projects:** `.sbx` project files, File › Recent Projects, Rename Project, automatic local autosave with recovery after a reload, and relinking of moved or renamed media (checked by content, so a different file is never linked by mistake).
- **Render:** MP4 (H.264 with AAC, or Opus where the browser has no AAC encoder), or audio only as WAV (16-bit PCM) or FLAC (where the browser can encode it), written directly to disk. A render has the project's size and frame rate or its own (letterboxed, cropped or stretched), with ready-made and saved output setups. MP3, WMV and AVI are listed but unavailable (see Known limitations). A render that fails or is canceled leaves the chosen file as it was.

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
- Projects saved by 0.2.8 use project format 14, which older versions refuse to open (they say so); 0.2.8 opens older projects as they were and asks before saving over them.
- VEGAS import is partial. The report says per item what was carried, what it rests on and what was kept without being processed: NewBlue's plug-ins, three unidentified ones, 3D motion, Master FX and automation. 0.2.7's transitions are drawn SandBox's way: no VEGAS render with them was available to compare. Projects from VEGAS 8 to Pro 15 and two from Pro 18 have been examined. About twenty effects, the timing, looping, framing and video levels were compared with VEGAS Pro 18's renders; the other effects follow published measurements or were built for VEGAS's controls, and say so. NewBlue's effects are not imitated.
- MP3 renders need an encoder extension that is not installed; FLAC needs a browser that encodes it (headless Chrome here does not); WMV and AVI cannot be written in the browser.
- Pitch shifting uses a phase vocoder: very short or percussive sounds smear somewhat, sounds lose up to about 1–2 dB, and very low notes shifted far can be up to about 10 cents off. Pitched events longer than 8 s are processed in 8 s pieces starting where you play, so a deep seek waits about as long as a short event does; the pieces are joined with 30 ms crossfades (export always waits for every piece). Pitch is per event (no pitch automation or formant control yet).
- Keyframe curves are the six presets; there are no hand-drawn Bézier handles or motion paths. Distortion's and the dynamics' level curves are not animated.
- Compositing is 2D only (no 3D track motion). Audio FX that change time are for events only, and an Event FX tail ends with its event. Denoise, Defocus and large Medians use cheaper versions of their filters; Flicker Control works on events only and averages up to 8 frames. Lens Correction has no list of lenses.
- The External Video Preview is a browser window: putting it full screen on another display needs a click in it, and choosing the display needs a browser that offers the Window Management API (Chrome and Edge do).
- Decoded audio is cached in about 3 minutes of chunks; audio that is playing is never evicted, so very many simultaneous long sources use more memory rather than dropping sound.
- Edits made during playback reach the sound after about 0.4 s (the mixing lead).
- No performance figures have been measured on real GPU hardware yet; see [docs/status.md](docs/status.md) for the checks to run.

## License

SandBox is licensed under the [GNU General Public License v3.0 or later](LICENSE). Third-party components and references are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
