# Third-party notices

## Distributed with SandBox

### Mediabunny 1.66.5

- Source: <https://github.com/Vanilagy/mediabunny> (npm package `mediabunny`, version 1.66.5, unmodified)
- License: Mozilla Public License 2.0 (<https://mozilla.org/MPL/2.0/>)
- Use: reading media containers and decoding and encoding through WebCodecs.

The built site includes Mediabunny's code unmodified. Its source is at the link above. MPL-2.0 allows combining it with GPL-3.0-or-later code in a larger work (MPL-2.0 §3.3).

### Signalsmith Stretch (revision 88061fd, library version 1.3.2) and Signalsmith Linear 0.6.6

- Source: <https://github.com/Signalsmith-Audio/signalsmith-stretch> at `88061fd4eda56a2353c5d65c74aa3f4ccf76f9da`, and <https://github.com/Signalsmith-Audio/linear> at tag `0.6.6`. The files used are copied unmodified into [third_party/](third_party/README.md).
- License: MIT. Copyright (c) 2022 Geraint Luff / Signalsmith Audio Ltd. (Stretch) and Copyright (c) 2025 Signalsmith Audio (Linear). The full license texts are in `third_party/signalsmith-stretch/LICENSE.txt` and `third_party/signalsmith-linear/LICENSE.txt`.
- Use: duration-preserving pitch shifting of audio events. Compiled together with SandBox's interface (`src/audio/stretch/stretch.cpp`) into `stretch.wasm`, which the built site includes.

The MIT license permits use in this GPL-3.0-or-later program; its copyright and permission notices are reproduced in the license files named above, which the source distribution includes.

The build tools (TypeScript, Vite and their dependencies, and Zig 0.17.1 for rebuilding `stretch.wasm`) are used only to build SandBox and are not distributed with it.

### BananaV (parts of its effects' processing, since 0.2.6)

- Source: <https://github.com/acasoq-web/BananaV> at revision `b90f41337eba58b8db03ee62f15e49c3faadf15e` (version 0.4.0).
- License: GPL-3.0-or-later, stated in the workspace's `Cargo.toml` (`license = "GPL-3.0-or-later"`) for every crate used here. Copyright: the BananaV authors.
- Approval: the owner approved limited, verified reuse of its processing code for 0.2.6.

SandBox is GPL-3.0-or-later too, so this code may be part of it under the same license. BananaV is written in Rust; what is used was rewritten in TypeScript and GLSL to fit SandBox's own effect system (its passes, parameters, presets, CPU reference and tests). The editor, its interface, engine, decoders and file handling are not used. Parts of BananaV that come from elsewhere under other terms were left out and are not in SandBox: the Arimo glyphs (`arimo.rs`, OFL), the lensfun lens list (`lens_correction/lenses.rs`, CC-BY-SA 3.0), the ACES transforms, the GL Transitions and its own noise and font assets. No look-up table, picture, sound, font or model file was copied.

**Picture** (all under `crates/effects/src/`; in SandBox `src/core/effects026.ts`, `colorMath026.ts`, `effects026Tables.ts`, `r250.ts` and `src/render/shaders026.ts`)

| BananaV | Used for | What was taken | Changed in SandBox | Checked here |
|---|---|---|---|---|
| `looks.rs` | LAB Adjust, Fill Light, Glint, Rays, Film Grain, Newsprint, Denoise, Looks, Bump Map, Lens Flare, TV Simulator (start) | Formulas, weights, the lenses' tables of elements, the ten looks' colors | Denoise reads 49 places instead of 441; TV Simulator's arithmetic was measured again on the owner's frames and replaced; Film Effects' particles are SandBox's | GPU against CPU; Newsprint, Bump Map, Lens Flare and TV Simulator against VEGAS's frames |
| `filters.rs` | Defocus, Quick Blur, Median, Min and Max, Offset and Wrap, Black Restore, Broadcast Colors, Mask Generator, Tiny Planet, Swirl, Pinch/Punch, Spherize, Wave | Formulas and constants | Median by a histogram up to 15 pixels, Defocus by 256 readings; pictures instead of integer buffers | GPU against CPU; Swirl, Spherize and Wave against VEGAS's frames (their laws were measured here before BananaV's were read, and agree) |
| `gradient_map.rs`, `spline.rs` | Gradient Map | The spline, its weight, the mixing | A table of up to nine colors | VEGAS's frames |
| `cookie_cutter.rs`, `border.rs`, `unsharp_mask.rs` | the effects of those names | Shapes, sizes, facets' light, blur reach | Cookie Cutter's repeats keep their own diagonal (BananaV squeezes them; VEGAS's frames of 4 × 3 do not) | VEGAS's frames |
| `color_corrector.rs`, `levels.rs`, `sharpen.rs`, `classics.rs`, `color_balance.rs`, `saturation_adjust.rs`, `white_balance.rs` | Color Corrector, Levels, Sharpen, Chroma Keyer, Color Balance, Saturation Adjust, White Balance | Tone weights, gamma curves, kernels, distances, light temperatures | None in substance | GPU against CPU |
| `grading.rs`, `color_grading.rs`, `color_match.rs`, `flicker_control.rs` | Color Grading, Color Match, Flicker Control | Order and formulas; frame weights | Curves are SandBox's; Flicker Control's window is at most 8 | GPU against CPU |
| `black_bar_fill.rs`, `layer_dimensionality.rs`, `effect_mask.rs`, `lens_correction.rs` (the two lens models only), `add_noise.rs`, `r250.rs`, `timecode.rs` (layout numbers) | the effects of those names; the masks of Glint and Rays | Formulas and proportions; the R250 generator's steps | Text is the system's font; no lens list | GPU against CPU |

**Sound** (in SandBox `src/core/audioFx026.ts`, `audioFx026Info.ts`, `audioPresets026.ts`, `src/core/veg/nativeAudio026.ts`)

| BananaV | Used for | What was taken | Changed in SandBox | Checked here |
|---|---|---|---|---|
| `crates/mixer/src/fx/` (dynamics, dither, filters, modulation, eq, delays, graphs, hammer, express, studio, studio2, restoration, offline) | the 31 audio effects of 0.2.6 | Algorithms and constants | Rewritten for blocks of any size with declared histories. Corrected: sounds near the soft limiter's knee were doubled in Chorus/Flanger's and Stereo Delay's loops; Wave Hammer let peaks past its ceiling; Audio Restoration's reduction did not reach what it was set to | `tests/audioFx026.test.ts`: levels, frequencies, times and ceilings measured on test sounds |
| `crates/timeline/src/audio_fx.rs` | controls, ranges, 375 factory presets | Names and values (VEGAS's own, as BananaV lists them) | — | every preset in range |
| `crates/timeline/src/veg/audio.rs` | reading their records in `.veg` files | Layouts | — | no project here has one: reported as inferred |

## Engineering references (no code included)

### BananaV

- <https://github.com/acasoq-web/BananaV>, studied at revision `b90f41337eba58b8db03ee62f15e49c3faadf15e` (version 0.4.0)
- License: GPL-3.0-or-later

(Until 0.2.5 nothing of BananaV was in SandBox; the parts used since are listed above.) SandBox's time representation, Pan/Crop model and effect formulas were informed by BananaV's design and by its documentation of how VEGAS Pro's effects behave. For the 0.2.0 `.veg` importer, BananaV (same revision) was consulted for format facts only: names of chunk GUIDs, the class GUIDs and names of VEGAS's audio plug-ins and generators, and the event channel values; [docs/veg-format.md](docs/veg-format.md) marks each such fact as "research". For 0.2.1, the same revision was consulted for: the settings-record word layouts of VEGAS's Distortion, ExpressFX Distortion and Pitch Shift plug-ins; the parameter names, ranges and defaults of those plug-ins and of Bump Map; the names and settings of some VEGAS factory presets (Distortion, ExpressFX Distortion, Pitch Shift); and the Time Stretch mode names. These are facts about VEGAS and its files, noted in [docs/veg-format.md](docs/veg-format.md). The processing of every 0.2.1 effect (Distortion, ExpressFX Distortion, Pitch Shift's stages, Color Curves, Convolution Kernel, Mirror, Spherize, Bump Map) is SandBox's own, written from the parameters' meaning, not from BananaV's implementations. For 0.2.2, the same revision was consulted for: the settings-record layouts of VEGAS's three default audio track plug-ins (Track Noise Gate, Track EQ, Track Compressor); the layout of Pan/Crop mask data (mask keyframes, paths, anchors, feathering and mode fields); the track envelope kinds (volume, pan, composite level, mute); the layout of Track Motion and its 2D Shadow and 2D Glow keys; the track header's Mute bit and the audio settings' Invert Phase word; the compositing mode numbers it reads; and its measured relation between VEGAS's blur range and a Gaussian's sigma. Each is a fact about VEGAS's files or output, noted as "research" in [docs/veg-format.md](docs/veg-format.md) and confirmed on the owner's projects where they contain it. The processing of every 0.2.2 component (Track Motion, Parent Motion, 2D Shadow and Glow, track envelopes, pan types, Gaussian Blur, Linear Blur, Deform, Track Noise Gate, Track EQ, Track Compressor) is SandBox's own. For 0.2.3, the same revision (re-checked as the repository's current revision) was consulted for facts about Pan/Crop masks only: the anchor kinds (corner, split, smooth, even), the order in which paths combine (positive adds, negative subtracts, clamped; the start value when the first active path is negative), that open, disabled and under-two-anchor paths mask nothing, the feather amount as a fraction of the picture's shorter side, and where the mask applies relative to the effects after Pan/Crop with Apply to FX on and off (together with the VEGAS Pro manual). SandBox's mask geometry, interpolation, rasterization, feathering, compositing and editor are its own. For 0.2.4, the same revision was consulted for facts only: the parameter names, ranges, defaults and factory preset values of VEGAS's Reverb (with its 19 modes and 10 early-reflection styles), Smooth/Enhance, Chorus, Vibrato and the ExpressFX Delay, Chorus and Flange/Wah-Wah plug-ins; the settings-record word layouts and divisors of those seven DirectX plug-ins (checked against the owner's projects, where the stored values equal VEGAS's defaults); the controls of the legacy video plug-ins VEGAS's own inventory does not describe (Swirl, Gradient Map, Light Rays, Soft Contrast, Threshold, Wave, TV Simulator, Pinch/Punch, Film Effects); and, for the custom compositors, the controls of VEGAS's Displacement Map and Height Map (names, ranges, defaults), the roles of their two inputs (the track's picture guides what is below; Flip swaps them), the neutral value 128, the edge handling, and the unit of Height Map's smoothness. SandBox's DSP (reverb network, chorus, delays, vibrato's resampling stage), its nineteen video effect formulas and its compositor arithmetic are its own designs; BananaV's measured VEGAS formulas for the compositors (its 8-bit map arithmetic and neighbour smoothing) were deliberately not reproduced. **Owner approval:** on 2026-12-08 the owner approved every 0.2.4 use of BananaV's facts listed above: the seven DirectX audio plug-ins' settings layouts, the legacy video plug-ins' controls, and the Displacement Map and Height Map compositors' controls, input roles, neutral value, edge handling and smoothness unit; together with the 0.2.3 use of its mask facts. For 0.2.5, the same revision was consulted for facts only. *Audio:* the parameter names, ranges, defaults, factory preset values and settings-record word layouts of VEGAS's Amplitude Modulation, Simple Delay, Parametric EQ and Gapper/Snipper; what those controls mean (the graph's scale and its blended seam, the right channel up to half a round behind, echoes falling 30 dB in the decay time, a filter drawn bin by bin and applied through FFTs, what the Gapper inserts and the Snipper cuts); the list of notes of VEGAS's tempo sync and where the records hold it; and the bus record's mute word. *Video:* the parameter names, ranges, defaults and factory preset values of the twelve new Video FX and of the corrected Starburst, Light Rays, TV Simulator and Soft Contrast; what their controls do; and these units and rules: Newsprint's cell for a dot size and its blending back below 0.15, Offset in 8-bit steps, Brightness and Contrast as one straight line, Black and White as the plain average, Crop without smoothing, Center burst's short rays a fifth as long. The processing (`src/core/audioFx025.ts`, `src/core/effects025.ts`, `src/render/shaders025.ts`) is SandBox's own. BananaV also measured VEGAS's exact curves for Levels, Color Corrector, Sharpen, Chroma Keyer and TV Simulator; they are deliberately not reproduced, since using them needs the owner's approval first. Deform was measured by SandBox on the owner's own render. **Awaiting the owner's confirmation**, like the uses approved before. SandBox is an independent TypeScript implementation and contains no BananaV source code, translated or otherwise. [docs/architecture.md](docs/architecture.md) describes where SandBox deliberately differs.

### VegTips Video FX list

- <https://github.com/zzzzzz9125/VegTips>, file `public/csv/videofx.csv` at commit `6da4dc89f564e39a1521ced5fda3de37fd990080`
- License: MIT

Consulted in 0.2.3 for the names of legacy VEGAS and NewBlue video plug-in classes by their UIDs. SandBox's catalog (`src/core/veg/catalog.ts`) records 18 of these UID–name pairs as display names (source "list"), attributed there; the list file itself and VegTips' code are not included, and no settings layout is taken from it. The owner approved this use on 2026-12-08.

### The owner's VEGAS Pro 18 inventory (private, not distributed)

The JSON file produced by `tools/vegas/SandBoxInventory.cs` in the owner's VEGAS Pro 18 (2026-12) was used in 0.2.4 as host evidence: plug-in names and UniqueIDs, the OFX parameter names, types and choice lists of the effects in THE EPICNESS OF FLIPPY, the compositing mode VEGAS reports for its custom-compositor tracks (Difference), and occurrence counts (which correlate the legacy Newsprint, Invert and Border classes with their OFX conversions). SandBox's catalog records the identities and the reasons; in 0.2.5 it was used again for the OFX ids of the twelve new effects, Solid Color and Test Pattern. The inventory itself, its preset lists (including the owner's personal presets) and the owner's projects are not included in SandBox or its factory presets.

### The owner's Deform research (private, not distributed)

The project `Deform Research.veg`, VEGAS Pro 18's render of it and the picture it shows are the owner's. They established the legacy Deform record's layout and how it is drawn (0.2.5); none of them is in SandBox or its repository.

### The owner's reference renders (private, not distributed)

VEGAS Pro 18's renders of New MAD VEG 3 Remake, THE EPICNESS OF FLIPPY and TV Simulator Research, the clip `fredcrazy.mp4` and a picture are the owner's. They settled how VEGAS times, frames and levels its pictures and how it draws about twenty effects (0.2.6; [docs/veg-format.md](docs/veg-format.md)); none of them is in SandBox or its repository.

VEGAS Pro is a trademark of its owner. SandBox is not affiliated with it. Its import of VEGAS projects is partial and is described, with its limits, in the import report and in [docs/veg-format.md](docs/veg-format.md); SandBox does not claim exact equivalence with VEGAS's output.
