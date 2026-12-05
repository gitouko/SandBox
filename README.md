# SandBox

SandBox is a free, open-source video editor that runs in your browser. It is made for YouTube Poops, YTPMVs and any other creative editing. You don't install anything or create an account. Your media is never uploaded: SandBox reads files straight from your computer and renders on your own machine.

**Status: prototype (0.1.2).** It is a working editor, but some areas are still unfinished; see [Known limitations](#known-limitations). 0.1.2 adds the first YTP/YTPMV tools: six keyframe curves with a zoomable keyframe view and curve display, animated Video FX, duration-preserving pitch shifting of audio events, Replace Media with optional looping, track dragging, Event Properties, and typed values for every number.

## Features

- **Project Media:** import video (MP4/H.264, WebM/VP9, MOV), audio (MP3, WAV, AAC, Opus, FLAC) and images (PNG, JPEG, WebP), with thumbnails and stream details.
- **Multitrack timeline:** as many video and audio tracks as you need, with mute, solo and track volume or opacity. Split (`S`), trim, move between tracks, copy/paste, duplicate, group/ungroup, snapping, zoom and undo/redo.
- **Linked audio and video:** a video with sound creates a linked pair of events that edit together.
- **Automatic crossfades:** overlap two events on a track to crossfade them (linear picture dissolve, equal-power audio). The toolbar toggle decides for overlaps you create from then on; existing crossfades stay as they are.
- **Pan/Crop:** position, scale, rotate, crop and flip each event in a resizable Pan/Crop workspace (zoom, pan, eight resize handles, a rotation handle, snapping, axis constraints) or by dragging directly in the preview.
- **Keyframes:** Linear, Fast, Slow, Smooth, Sharp and Hold curves, in a keyframe view you can scroll and zoom down to single frames, with multi-select, drag, copy/paste, typed times and a graph of any animated value. Splitting an animated event gives the new half its own starting keyframe without changing the motion.
- **Video FX:** HSL Adjust, Invert and Vignette, combined in any order per event, with bypass and reset, static or animated with keyframes. Adding an effect to a selection gives every selected video event its own copy.
- **Pitch:** transpose audio events by semitones and cents (±2 octaves) without changing their length: `=`/`-` a semitone, with Shift an octave, with Ctrl a cent; Ctrl+Shift resets. Each selected event moves from its own pitch.
- **Replace Media:** swap the file behind every event that uses it, keeping timing, offsets, Pan/Crop, effects and pitch; a shorter file can loop.
- **Event Properties** (`Alt+Enter`): exact position, length, source start, opacity, gain and pitch. Every number in SandBox can be typed.
- **Tracks:** drag a track header to reorder tracks.
- **Generated text:** font, size, color, bold/italic, alignment and multiple lines, positioned like any other picture.
- **Playback:** audio-clocked preview with synchronized sound, frame stepping and scrubbing.
- **Projects:** `.sbx` project files, automatic local autosave with recovery after a reload, and relinking of moved or renamed media (checked by content, so a different file is never linked by mistake).
- **Render:** MP4 (H.264 with AAC, or Opus where the browser has no AAC encoder) or WebM (VP9 with Opus), written directly to disk. A render that fails or is canceled leaves the chosen file as it was.

## Using SandBox

Use a current **Chrome or Edge** on a desktop computer. SandBox needs WebCodecs, WebGL 2 and AudioWorklet, which these browsers provide. Firefox and Safari are not supported yet.

1. Drag files into **Project Media** (or click **Import Media…**), then drag them onto the timeline.
2. Press **Space** to play. Click the ruler to move the cursor and **S** to split there.
3. Double-click a video event to open **Event FX** (Pan/Crop, effects and text). Resize the window from its edges or maximize it from its title bar. Drag an effect from the **Video FX** tab onto an event. Tick **Animate** on an effect to keyframe it; add keyframes with **Add** or by changing a value at another time.
4. Select audio events and press `=` or `-` to change their pitch; right-click an event for more, or press `Alt+Enter` for its properties.
5. Use **File → Save** to keep a `.sbx` project. It references your media files rather than copying them, so keep those files. If you move them, use **File → Locate Missing Media…** to reconnect.
6. Right-click media in **Project Media** to replace it with another file or make it loop. Click **Render** to produce a video file.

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
- Projects saved by 0.1.2 use project format 2, which 0.1.0 and 0.1.1 refuse to open (they say so); 0.1.2 opens older projects.
- Pitch shifting uses a phase vocoder: very short or percussive sounds smear somewhat, sounds lose up to about 1–2 dB, and very low notes shifted far can be up to about 10 cents off. Long pitched events are processed from their start, so playback that starts deep inside one may stay silent for a moment. Pitch is per event (no pitch automation or formant control yet).
- Keyframe curves are the six presets; there are no hand-drawn Bézier handles or motion paths.
- Decoded audio is cached in about 3 minutes of chunks; audio that is playing is never evicted, so very many simultaneous long sources use more memory rather than dropping sound.
- Edits made during playback reach the sound after about 0.4 s (the mixing lead).
- No performance figures have been measured on real GPU hardware yet; see [docs/status.md](docs/status.md) for the checks to run.

## License

SandBox is licensed under the [GNU General Public License v3.0 or later](LICENSE). Third-party components and references are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
