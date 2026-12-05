# SandBox

SandBox is a free, open-source video editor that runs in your browser. It is made for YouTube Poops, YTPMVs and any other creative editing. You don't install anything or create an account. Your media is never uploaded: SandBox reads files straight from your computer and renders on your own machine.

**Status: prototype (0.1.3).** It is a working editor, but some areas are still unfinished; see [Known limitations](#known-limitations). 0.1.3 adds an effect chain where Pan/Crop has its own place, an expandable keyframe hierarchy with every parameter animated on its own, organizers for Video FX, Audio FX, Transitions and Media Generators with presets and previews, six transitions, five media generators, a time selection with loop playback, and rendering of the selection only. 0.1.2 added six keyframe curves, animated Video FX, pitch shifting, Replace Media with looping, track dragging, Event Properties and typed values for every number.

## Features

- **Project Media:** import video (MP4/H.264, WebM/VP9, MOV), audio (MP3, WAV, AAC, Opus, FLAC) and images (PNG, JPEG, WebP), with thumbnails and stream details.
- **Multitrack timeline:** as many video and audio tracks as you need, with mute, solo and track volume or opacity. Split (`S`), trim, move between tracks, copy/paste, duplicate, group/ungroup, snapping, zoom and undo/redo.
- **Linked audio and video:** a video with sound creates a linked pair of events that edit together.
- **Automatic crossfades:** overlap two events on a track to crossfade them (a dissolve unless you choose another transition, equal-power audio). The toolbar toggle decides for overlaps you create from then on; existing crossfades stay as they are.
- **Transitions:** Dissolve, Linear Wipe, Clock Wipe, Iris, Push and Slide, with their own settings and curve. Drop one on a crossfade, on a cut (it becomes an overlap, as far as the media allows, and linked audio follows) or on an event's edge (a fade in or out against what is below). Double-click its badge to change the kind, settings or duration.
- **Media generators:** Titles & Text, Solid Color, Color Gradient (linear or radial), Checkerboard and Shapes, placed and animated like any other picture.
- **Organizers:** Video FX, Audio FX, Transitions and Media Generators tabs with search, categories, favorites, presets with previews and descriptions; apply by double-click or by dragging onto the timeline.
- **Pan/Crop:** position, scale, rotate, crop and flip each event in a resizable Pan/Crop workspace (zoom, pan, eight resize handles, a rotation handle, snapping, axis constraints) or by dragging directly in the preview.
- **Keyframes:** Linear, Fast, Slow, Smooth, Sharp and Hold curves, in a keyframe hierarchy like VEGAS's: a row per chain item that expands into its parameters and their components, each with its keys, its curve and a typed value. Scroll and zoom down to single frames; multi-select, drag, copy/paste, typed times; every parameter can be animated on its own. Splitting an animated event gives the new half its own starting keyframes without changing the motion.
- **Video FX:** HSL Adjust, Invert and Vignette, in any order per event, before or after Pan/Crop (drag them in the chain, or Alt+Left/Right), with bypass and reset, static or animated. Adding an effect to a selection gives every selected video event its own copy.
- **Pitch:** transpose audio events by semitones and cents (±2 octaves) without changing their length: `=`/`-` a semitone, with Shift an octave, with Ctrl a cent; Ctrl+Shift resets. Each selected event moves from its own pitch. The Pitch Shift presets in the Audio FX tab set the same pitch.
- **Time selection:** drag on the ruler to select a range (drag its edges to change it, or type exact times), press `Q` to loop playback over it, and render only the selection.
- **Replace Media:** swap the file behind every event that uses it, keeping timing, offsets, Pan/Crop, effects and pitch; a shorter file can loop.
- **Event Properties** (`Alt+Enter`): exact position, length, source start, opacity, gain and pitch. Every number in SandBox can be typed.
- **Tracks:** drag a track header to reorder tracks.
- **Playback:** audio-clocked preview with synchronized sound, frame stepping and scrubbing.
- **Projects:** `.sbx` project files, automatic local autosave with recovery after a reload, and relinking of moved or renamed media (checked by content, so a different file is never linked by mistake).
- **Render:** MP4 (H.264 with AAC, or Opus where the browser has no AAC encoder) or WebM (VP9 with Opus), written directly to disk. A render that fails or is canceled leaves the chosen file as it was.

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
- Projects saved by 0.1.3 use project format 3, which older versions refuse to open (they say so); 0.1.3 opens older projects and asks before saving over them.
- Pitch shifting uses a phase vocoder: very short or percussive sounds smear somewhat, sounds lose up to about 1–2 dB, and very low notes shifted far can be up to about 10 cents off. Long pitched events are processed from their start, so playback that starts deep inside one stays silent for that event until processing catches up (export always waits). Pitch is per event (no pitch automation or formant control yet).
- Keyframe curves are the six presets; there are no hand-drawn Bézier handles or motion paths.
- Transitions are picture transitions; there are no audio fades for entrance and exit transitions yet, and no compositing (blend) modes.
- Decoded audio is cached in about 3 minutes of chunks; audio that is playing is never evicted, so very many simultaneous long sources use more memory rather than dropping sound.
- Edits made during playback reach the sound after about 0.4 s (the mixing lead).
- No performance figures have been measured on real GPU hardware yet; see [docs/status.md](docs/status.md) for the checks to run.

## License

SandBox is licensed under the [GNU General Public License v3.0 or later](LICENSE). Third-party components and references are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
