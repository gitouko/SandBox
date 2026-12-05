# Status and continuation

Updated: 2026-12-04, at the end of the first development session (prototype stages 1 to 5, plus initial stabilization).

## Where things stand

- **Branch:** `main` (local git repository; nothing pushed or published).
- **Implemented:** the whole approved prototype scope. That covers media import, the multitrack timeline with linked A/V, split/trim/move/copy/paste/duplicate/group, unlimited tracks with mute/solo/level, automatic crossfades with a toggle, Pan/Crop (window and direct preview manipulation) with linear/hold keyframes, the HSL Adjust/Invert/Vignette chain, generated text, audio-clocked playback, `.sbx` save/open, autosave and recovery, relinking, and MP4/WebM export.
- **Dependencies:** `mediabunny` 1.66.5 (runtime) and `typescript` 7.0.2, `vite` 8.4.1, `@types/node` 24.19.4 (development), all approved by the owner on 2026-12-04.

## Verification evidence

The environment was Linux, headless **Chrome for Testing 158** with **software WebGL** (SwiftShader/llvmpipe) on 2 vCPUs. Everything below was executed in this session.

| Check | Result |
|---|---|
| `npm test`: 61 unit tests (time, edits, history, Pan/Crop, crossfades, effects, mixer, `.sbx`) | pass |
| `npm run check` (app and tests, strict, no unused code) | clean |
| GPU vs CPU effect math (`tests/browser/effects.html`, 12 cases) | max difference ≤ 1.7/255, except 5/255 at near-white colors with HSL saturation 1.7 |
| Frame-exact preview: 14 frames of a frame-index test video identified by their bit pattern | all exact |
| Sequential decode lanes (playback and export path): forward, backward and far jumps | all exact |
| 60 rapid seeks, then a final seek | latest frame shown |
| Split (`S`), mouse move and mouse trim in the real timeline, verified pixel by pixel | source alignment kept |
| Undo ×3 / redo ×3 after split/move/trim | exact state restored |
| Crossfade at its midpoint vs 50/50 average of each event alone | max difference 0.5/255 |
| Preview drag moves the picture by the expected source pixels; undo restores | pass |
| Keyframes added in Event FX; value at the midpoint interpolates linearly | pass (370 of 640→100) |
| Invert via drag from Video FX; HSL saturation 0 by typing; chain reorder | pixels inverted ±2, gray ±2, order correct |
| Text event via `T`, edited in the window, visible in the export | pass |
| Playback for 2.5 s | the audio clock advanced 2.35 s, including preroll |
| Autosave → reload → Restore → relink 4 files | project JSON identical, frame identical |
| Export MP4 1920×1080 30 fps, 12 s, through the Render dialog | ffprobe: 360 H.264 High frames, Opus 48 kHz stereo; decodes cleanly; frames show the right content |
| A/V sync in export (flash on frame 30 + click at 1.000 s, event at 0.5 s) | flash 1.500 s, click 1.500 s, **0.0 ms offset** |
| Container rotation 90/180/270 vs ffmpeg autorotate | all match (mean difference ~8/255 from resampling) |
| 10,000 events on one track | split 6–8 ms, undo 0.3 ms, select all 1–4 ms, serialize 12–17 ms, timeline redraw ≤ 1 ms (zoomed out or in) |
| Layout screenshots at 1366×768 @1× and 1707×1067 @1.5× | no overlap or clipping |
| Console errors across all flows | none |

**Not verified yet:**
- Anything on the owner's hardware: a real GPU, Windows, Edge.
- AAC encoding: this Linux Chrome has no AAC encoder, so MP4 exports here used the Opus fallback.
- Audible playback quality and the length of a 30-minute endurance run.
- Real camera or phone files, variable frame rate media, and very long sources.
- Keyboard-only and screen-reader use beyond basic labels.

## Performance

Under software WebGL on 2 vCPUs, the paused preview draws in 0.3–1 ms of JavaScript time. During playback, frames take 100–200 ms because software rasterization dominates (JavaScript self-time stayed small in the CPU profile), and about half of the frames were dropped. Export ran at about 5 fps for 1080p. **These numbers say nothing about the target hardware.** The provisional targets (warm start < 2 s, edits < 50 ms, real-time 1080p60, two 1080p30 layers, three effects in real time, 30-minute endurance) still need measuring on the Dell G16 (RTX 4070) in Chrome and Edge.

## Known limitations and risks

- Only Pan/Crop is keyframed (by design for the prototype). There is no ripple editing, transitions library, or audio effects (non-goals).
- The audio resampler is 4-point Hermite, not band-limited.
- The decoded-audio cache holds about 180 s of stereo audio in total. Many simultaneous long audio tracks could evict chunks still needed, causing brief dropouts in preview only; export waits for every chunk.
- Edits during playback reach the sound after about 0.4 s (the mix lead).
- The project-wide crossfade toggle re-renders every existing overlap. VEGAS only applies its toggle to new overlaps.
- Direct manipulation of a *rotated*, letterboxed Pan/Crop box drops its letterbox (see architecture).
- The bundle is 658 kB (179 kB gzipped), mostly Mediabunny. Code-splitting the export path is a possible later optimization.

## Next actions

1. **The owner runs it on the G16.** `npm install && npm run dev`, then run the workflow with real YTP source material in Chrome and Edge. Open `/tests/browser/effects.html` to check effect parity on the RTX 4070. Report the preview stats line (render ms, dropped frames) for 1080p30/60 sources and two-layer projects, and whether MP4 export produces AAC.
2. Stage 6 measurements against the targets on that hardware. Profile the actual bottleneck before optimizing; candidates are video frame upload, decoder count, and preview scale.
3. A 30-minute endurance playback run, watching memory (decoder lanes, texture cache, PCM cache).
4. Decide whether to add a repo-level browser test runner for the `tests/e2e` checks (this would be a new development dependency and needs approval).
