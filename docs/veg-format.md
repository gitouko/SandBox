# VEGAS project (.veg) — working format notes

What SandBox's importer (`src/core/veg/`) reads, where each fact comes from, and what is still unknown. This is a working specification for interoperability, written from SandBox's own reading of project files; it is not VEGAS documentation and it will change as more projects are examined.

**Evidence levels** used below:

- **Measured** — established on the owner's corpus (4 projects: VEGAS 8.0, Pro 11.1 ×2, Pro 12.0; 10,800 events; every record of every layout consumed exactly, see `tests/veg.test.ts`).
- **Research** — a fact stated by the open BananaV research project (`github.com/acasoq-web/BananaV`, revision `b90f41337eba58b8db03ee62f15e49c3faadf15e`), consulted for format facts only. **No BananaV code was copied, translated or vendored.**
- **List** — a public list of VEGAS plug-ins (a VEGAS forum post, 0.2.2; the MIT-licensed VegTips Video FX list, 0.2.3): names only, never a settings layout.
- **Inferred** — SandBox's own reading, consistent with the corpus but not confirmed against VEGAS output.

Imported files are read-only: SandBox never writes, rewrites or executes anything from a `.veg` file, and makes no network request from a path in it.

## Container (measured)

- **Wave64 RIFF.** Chunk ids are 16-byte GUIDs (Windows byte order); sizes are u64 **including** the 24-byte header; chunks are aligned to 8 bytes. `LIST` chunks carry a 16-byte list-type GUID after the header. The root is `RIFF` with list type `46C429EF-904A-11D2-8722-00C04F8EDB8A` (project).
- Zero padding after the last chunk of a list occurs and is tolerated.
- The reader checks every size against its parent and the file, bounds nesting depth (48), chunk count (2 M), text length (32 K units) and file size (512 MiB). A size that does not fit, a truncated file or a non-Wave64 file is refused with a message; the current project is not touched (`riff.ts`, `VegFormatError`).
- Inside a chunk, every structure starts with its own size (u32). Readers choose a layout **by that size**, never by guessing; a structure that does not fit its layout becomes an issue (`VegRangeError` → report row) and the rest is still read.

## Chunks (measured)

| GUID (prefix) | Content |
|---|---|
| `B28F2D5A` | Project header |
| `B28F2D5B` / `B28F2D5D` | Media list / media item |
| `4D6C0747` / `4D6C0748` / `4D6C0749` | Track list / track (LIST) / track header, also the event list's type |
| `4D6C074A` / `168D206A` / `168D206D` | Event (LIST) / event header / take |
| `D54AD82A` | Audio event properties |
| `FC2B3BCE` / `FC2B3BCF` | Video event properties (with fade transitions) |
| `1AF0E4E4` / `1AF0E4E5`, `20E4E6B9` / `1AF0E4E6` | Event FX list / track FX lists / effect record |
| `6697A914` | Video output FX |
| `884BACFF` | Pan/Crop (an inner 32-bit RIFF) |
| `84701B5A` / `84701B5D` / `84701B5C` | Event envelopes / track envelopes / envelope |
| `69D46C26`/`27`, `69D46C28`/`29` | Audio track settings, video track settings |
| `F79298F4`, `B66A95CE` | Audio track FX chain, audio event FX chain |
| `D24DF987` | Track Motion (detected only) |
| `90020EF4` / `ABF76256` | Markers / marker or region |
| `B8E73E18` / `E901E132` | Groups / group |

## Header (measured)

`0x0C` sample rate (u32), `0x10` frame rate (f64), `0x18` tempo (f64), `0x28` beat note (u16), `0x2A` beats per measure (u16), `0x38` count of video settings items. Four UTF-16 texts follow the structure (lengths at `0x3C`, `0x40`, `0x44`, `0x6C`), then the video settings items. Item sizes: **0x138** (VEGAS 8) and **0x2C0** (Pro 11/12); fields used: `0x04` width, `0x08` height, `0x0C` pixel format, `0x38` frame rate (f64; agrees with the header's in every file), `0x40` pixel aspect (f64). Only the first item is the project's.

Version: header `0x04` (e.g. `0x080000` VEGAS 8.0, `0x0B0100` Pro 11.1, `0x0C0000` Pro 12.0).

## Time (measured)

All times are signed 64-bit counts of **100 ns**. SandBox ticks (141,120,000/s) = units × 1764/125, converted with BigInt and checked. A time within one unit of a frame boundary of the project rate is taken as that boundary (VEGAS stores NTSC frame times rounded to 100 ns); any other time keeps its own value, unsnapped. Frame rates map to exact fractions (29.97… → 30000/1001); a rate SandBox cannot keep exactly is replaced by the nearest supported one and reported.

## Media (measured)

Size `0x50`/`0x60`. `0x3C` media id; UTF-16 path at the structure's end (lengths of four texts at `0x24`, `0x28`, `0x2C`, `0x40`). Paths starting `META:\` are generated media; `META:\SubClip\{path} (n)[start][length][reverse]` is a subclip (fields in 100 ns; `reverse` `1` seen once). A subclip's events do not repeat looping media (0.2.8: see its research notes). A generated media's generator follows its texts: a `0x224` record (`0x08` duration, `0x1C` name) and a `0xB0` stream record (`0x0C` width, `0x10` height, `0xB0` count) followed by the generator's effect record.

Generators recognized (class GUID): `D9DD0DFC…` Solid Color (research; measured colour as BGRA floats), `0FE8789D…` Text (RTF text, size in points scaled by frame height/480 — inferred), `C55DDAF9…` Test Pattern (not mapped; transparent placeholder, record kept).

## Track header and settings (measured)

Header: `0x04` flags, `0x0C` kind (2 audio, 3 video), name at the end (length `0x10`). Header sizes `0x34` (8) / `0x38` (11/12). Audio settings: `0x0C` volume (f32, linear), `0x10` pan (f32, −1…1; mapped to a Stereo Pan effect — inferred law). Video settings: `0x64` compositing mode, `0x68` level (f32), `0xAC` compositing depth (parent/child). Compositing numbers: **4 Source Alpha, 1 Add** (measured on the corpus); 2 Subtract and 3 Multiply inferred; other values reported as unknown.

## Event header (measured)

`0x04` flags (`0x200` normalize), `0x08` kind, `0x10` start, `0x18` length, `0x20` active take, `0x24` name length, `0x28` playback rate (f64), `0x40` event id (u64). Sizes `0x58` (8) / `0x60` (11/12). After the name, a `0x48` record: `0x0C` level (f32), `0x10` normalize gain (f32, when flag `0x200`), `0x14`–`0x20` four curve numbers (fade-in, fade-out, two unknown), `0x28` fade-in length, `0x30` fade-out length.

Fade curves: 1 linear, 2 fast, −2 slow, 4 smooth, −4 sharp (measured values; shapes inferred). Fade-outs are named by how they begin, so an audio fade-out's Fast/Slow are swapped when mapped to SandBox's curves; a video exit uses the same name.

**Takes** (`168D206D`): `0x08` stream, `0x10` source offset, `0x18` remaining length, `0x20` name length, `0x24` media id. All takes are kept; the active one plays.

**Playback rate** (header `0x28`): a rate ≠ 1 plays the source at that speed (source clock separate from the animation clock). Reversed subclips play backward from `start + length − offset`. Rated audio keeps its pitch — the stretch-method field (`0x0C` of the audio record) is read as a pitch-preserving method (**inferred**; verify with a reference render).

## Audio event properties (measured)

Size **0x18** (VEGAS 8): `0x04` channels, `0x08` flags, `0x0C` method, `0x10` pitch (f64, semitones). Size **0x28** (Pro 11/12): a word inserted at `0x10` (read as lock-to-stretch, inferred) and pitch moved to `0x14`. Channels: 1000 Both (every corpus event); 1001 Right, 1002 Left, 1005 Combine, 1006 Swap (**research**, not yet seen in a project; imported as such and reported as inferred).

## Video event properties (measured)

`0x04` flags (bit 0 maintain aspect), `0x70`/`0x74` counts of fade-in/out transition records that follow the structure, `0x78` undersample (f64).

## Effect records (measured)

Three layouts, chosen by the size field:

- **OFX host** (`0x30`…): host GUID `A2FC1A41…` at `0x04`, `0x14` context, `0x20` flags (bit 0 bypass, `0x80` before Pan/Crop), plug-in id and preset name (lengths `0x28`, `0x2C`; id like `{Svfx:com.sonycreativesoftware:hsladjust}`), then the parameters: total bytes, count, and per parameter its value size, name and value. Value shapes (value bytes / keyframe bytes / numbers with Bézier handles): 4/16/0, 8/52/1, 16/92/2, 24/132/3, 24/36/0, 32/44/0; texts are a byte count, the text and a zero key count. OFX interpolation numbers: 1 linear, 2 fast, 3 slow, 4 smooth, 5 sharp, 7–10 Bézier, otherwise hold.
- **Native** (`0x38`): class GUID `0x04`, settings size `0x14`, key count `0x18`, instance `0x20`, flags `0x2C`, preset name length `0x34`; then the name, the settings, and per key a `0x1C` record (`0x04` time, `0x0C` curve, `0x18` data size) and its data.
- **Native, VEGAS 8** (`0x34`): the same fields without the preset name — identified by exact consumption of every record in the VEGAS 8 project.

Native curves (keys, Pan/Crop, Track Motion): 0 linear, 1 hold, 2 slow, 3 fast, 4 smooth, 5 sharp (measured values; shapes inferred).

Effect identity: by OFX plug-in id or native class GUID only — never by preset name. Mapped (`veg/nativeFx.ts`): OFX `hsladjust` → HSL Adjust (parameters AddToHue, Saturation, Luminance), OFX `invert` → Invert (BlendAmount), native `C3062BE7…` → Invert (legacy; inferred from its single f64 setting, keyed in the corpus), and since 0.2.1:

- OFX `mirror` → Mirror: Angle (degrees), Center (OFX point, origin lower left — turned to SandBox's top left), Background (RGBA).
- OFX `spherize` → Spherize: Center, Amount, ScalingHorizontal/ScalingVertical (the area's size), ScalingProportional. `Scaling` is the UI group's open state (0 and 1 occur with identical settings) and is ignored.
- OFX `convolutionkernel` → Convolution Kernel: Row{r}Column{c} (nine weights), Rotation, Scale, Offset, AutoNormalize. `Row1`–`Row3` are group states (always 0) and ignored. Presets in the corpus: Find Edges (1 1 1 / 1 −8 1 / 1 1 1), Emboss (2 0 0 / 0 0 0 / 0 0 −2, offset 0.5), Bump (20 0 0 / 0 1 0 / 0 0 −20).
- OFX `bumpmapfilter` → Bump Map: LocationSrc (x, y, height), LocationDst, Type (0 directional, 1 spotlight, 2 omnidirectional), Intensity, Focus, Ambience, Shininess, BumpHeight, BumpChannel (0–3: red, green, blue, alpha; default 1), WhiteIsHigh. `Location` is a group state.
- OFX `colorcurves` → Color Curves, from its `Property` text parameter (base64; **measured**, every corpus record is exactly 20 + 104 × points bytes): u32 version (1), four u32 point counts, then the points, 104 bytes each: f64 x, f64 y (0–255), u32 (point type/selection, ignored), 4 flag bytes, the in handle (f64 length share, f64 slope, f64 dx, f64 dy), two u32 (selection, ignored), the out handle (same four f64), two u32. In the files checked dx = share × the distance to the neighbouring point and dy = dx × slope; SandBox uses dx, dy as the Bézier control offsets. **Inferred:** the four curves are red, green, blue and alpha (the preset "Blues and Yellows" inverts only the third; "Negative Shadows" changes the first three alike; the fourth is straight in every record). A Color Curves without `Property` and with a preset name SandBox has (only "Blues and Yellows" in the corpus) takes that preset's curves, reported as inferred.

Named OFX keyframes are kept in the native record since 0.2.1 (`ofxKeys`: animation time, native frame, interpolation, value; with the project rate the frames count), so a later SandBox can carry animated effects over. Every carried effect keeps its native record too, marked `mapped`.

## Audio plug-in chains (measured, research for names)

A header (kind, version, plug-in class and name, two numbers, a WAVEFORMATEX with its extra bytes, a number), the plug-in count and a number, then per plug-in: class GUID, bypass word, name, the class again, the settings size (twice) and the settings. Names of class GUIDs (Track Compressor/EQ/Noise Gate, Sony effects) are from research.

**VEGAS 5's Audio Track FX (0.3.4; verified on one project of format `0x50000`, 13 items on three tracks).** Not one chain record but a list `69D46C24-7F0B-11D2-8717-00C04F8EDB8A` inside the audio track's list, with one chunk `69D46C25-7F0B-11D2-8717-00C04F8EDB8A` per plug-in, in chain order. Every version before 0.3.4 read such a track as having no effects and said nothing. Offsets from the start of an item's data (after its 24-byte chunk header):

| Offset | Type | Meaning | Evidence |
|---|---|---|---|
| `0x00` | u32 | 8 | in all 13 |
| `0x04` | u32 | bytes from `0x0C` to the end of the settings | fits exactly in all 13 |
| `0x08` | u32 | unknown, 0 | kept with the record when not 0 |
| `0x0C` | u32 | bytes from `0x14` to the end of the settings | fits exactly in all 13 |
| `0x10` | u32 | unknown, 0 | kept when not 0; **not** read as bypass: no bypassed effect has been seen in this form |
| `0x14` | GUID | the plug-in's class | the same classes as in later chains |
| `0x24` | u32 | the name's length in UTF-16 units, without its end | |
| `0x28` | UTF-16 | the name, then one zero unit | |
| next | u32 ×2 | the settings' size, twice | equal in all 13 |
| next | bytes | the settings, a format GUID first, as in the later chain | sizes 36 (Noise Gate), 148 (EQ), 60 (Compressor), 576 (Distortion), 32 (ExpressFX Delay) |

- **A chunk that ends early.** The ExpressFX Delay's sizes give 122 bytes; its chunk holds 120, a multiple of 8, where 128 would have been needed (the other four sizes come out as multiples of 8 by themselves). The last 2 bytes are not in the file. Its three known words are; the fourth word, whose meaning is not known, is half there. The reader takes what is there, counts what is missing (at most 7 bytes; more is damage), reads nothing from the next chunk and fills nothing in.
- An item that does not fit its own sizes keeps its place in the chain as a record of layout `item-unread` with its whole data, is reported, and does not stop the others.
- **Both forms in one track** have not been seen (VEGAS 8 already writes only the later one). Should it happen, the later chain is used when it holds anything, and the older list is reported.
- The settings are read by the layouts below. They give plausible values (track 7: Compressor 50:1 at 0 dB; track 9: 25 dB in and out; Distortion −60 dB dry, +24 dB wet through a curve that jumps from −84 dB to 0); **no VEGAS 5 render has been compared**, and VEGAS 4, 6 and 7 files have not been seen at all.
- Projects 0.3.3 or earlier imported kept no trace of these effects: Re-evaluate Native Compatibility adds them from the original `.veg`, before effects added since, to tracks that hold no native audio record.

Since 0.2.1 three DirectX plug-ins are carried (Audio Event FX in chain order; on tracks Distortion and ExpressFX Distortion only). Their settings records are a 16-byte format GUID then little-endian 32-bit words; the word layouts are **from BananaV's tables** (revision `b90f413`, format facts only, no code copied), confirmed against the corpus where values are known:

- ExpressFX Distortion (`00000002-0F56-11D2-9887-00A0C969725B`): words 0–3 = distortion, slew, hard clipping, mix (thousandths). The corpus's `0, 1000, 1, 1000` is the "Mangle" preset.
- Pitch Shift (`ED1B4100-93BE-11D0-AEBC-00A0C9053912`): words 0 semitones, 1 cents, 2 accuracy, 3 preserve duration, 4 stretch mode (0 = A01), 8 anti-alias; words 6–7 hold an f64 that matches 2^(semitones/12) in the corpus (not read).
- Distortion (`39224540-6F92-11D0-AEBC-00A0C9053912`): words 0 low-pass on, 1 its frequency, 2 dry and 3 wet (tenths of dB), 4 slew on, 5 slew amount; word 8 the positive half's point count and from word 9 its points (input, output in tenths of dB); word 73 the negative half's count and from 74 its points; byte 552 of the record the plug-in's own bypass. The corpus's records are −60 dB dry with +24, +13.6 or 0 dB wet on the straight line (1,330 instances).

Since 0.2.2 VEGAS's three default track plug-ins are carried as Audio Track FX (layouts **from BananaV's tables**, confirmed on the corpus; after the 16-byte format GUID, little-endian):

- Track Noise Gate (`869419DD-501F-11D3-8CDC-00C04F6B8E4C`): words 0 attack (ms), 1 release (ms), 2 threshold (tenths of dB), 3 bypass; VEGAS 8's shorter record ends after word 2 with the −1 end word, so its bypass is not read from there.
- Track Compressor (`23C9F225-40EC-11D2-9D36-00C04F8EDC1E`): f32 0 input, 1 output (dB; 25 in both is in use, and since 0.3.4 not cut to 20), 2 threshold (dB), 3 ratio, 4 attack, 5 release (ms); words 6 auto gain, 7 smooth knee.
- Track EQ (`8CB69A0A-10E8-11D2-9B89-00104B8D13C2`): words 0–3 the four bands' gains (tenths of dB), 4–7 bandwidths (tenths of an octave), 8–11 frequencies (Hz), 12–15 modes + 1 (low shelf, band, high shelf), 16–19 rolloffs + 1 (6, 12, 18, 24 dB/oct), 20–23 band switches, 25 bypass, 26–31 channels (newer releases). In VEGAS 8 (scan.veg) the record is shorter: the rolloff words are read as in later releases (**inferred**, reported).

Every corpus instance is at VEGAS's neutral defaults except scan.veg's Track EQs (band 1: a −15 dB low shelf at 80 Hz, 6 dB/oct). Neutral instances are carried and skipped while neutral (no processing cost). Other plug-ins stay preserved (not processed) and are reported.

## Pan/Crop (measured)

An inner 32-bit RIFF: `LIST EPCP` holding `EPCS` (`0x00` flags: bit 0 keep aspect, bit 1 fill, bit 2 masks Apply to FX; `0x2C`/`0x30` the media's native size), `LIST POSL` of `POSK` keys (`0x00` time, `0x10` curve, `0x14` width, `0x1C` height, `0x24` centre x, `0x2C` centre y, `0x34` angle in radians, `0x3C`/`0x44` pivot, `0x4C` smoothness), `KFRS` (`0x00` the Mask switch) and `LIST MSKL` (masks). Negative width/height are flips. Keys are in the media's native size, which SandBox keeps as the event's reference when the media is replaced by a file of another size.

**Masks (layout: research from BananaV, read since 0.2.2; applied since 0.2.3).** `MSKL` holds `LIST MSKK` mask keyframes: `MSKB` (`0x00` time i64, `0x10` curve u32) and `LIST PTHL` of `LIST PATH` paths: `PTHB` (`0x00` path id i64, `0x10` feather amount f64, `0x18` flags u32 — 1 closed, 2 antialias, 4 negative in older files —, `0x1C` feather kind i32 — 0 none, 1 in, 2 out, 3 both; below 0 in older files —, `0x20` opacity f64, `0x28` mode i32 — 0 disabled, 1 positive, 2 negative; below 0 in older files) and `LIST ANCL` of `ANCP` anchors (`0x00` anchor id i64, `0x08`/`0x10` the point, `0x18`/`0x20` and `0x28`/`0x30` the incoming and outgoing tangent ends — absolute, in source pixels —, `0x38` kind i32: −1 corner, 0 split, 1 smooth (handles in line), 2 even). Every Pan/Crop can hold an empty `MSKL`; only paths or the switch make a mask.

- **Kept losslessly (0.2.3).** Ids and times are signed 64-bit values; SandBox keeps them as decimal strings (`NativeMask`, format 9) so no id or time above 2^53 is rounded, and converts native time to ticks with the one checked pathway (`veg/units.ts`: ticks = n × 1764 / 125 to the nearest tick, ties away from zero, in BigInt; a result beyond ±2^53 is refused). Bounded: 2,000 keys, 64 paths, 2,000 anchors per path; beyond that, or on a short record, the mask is marked truncated and reported. The whole `MSKL` list is also kept as base64 (up to 256 KB), so nothing the reader skips is lost and Re-evaluate can re-read it.
- **Applied (0.2.3).** At import each native mask becomes SandBox's editable mask (`core/veg/nativeMask.ts`): keys at the event's animation origin plus the native time, paths by id, anchors with handles relative to their point (absolute − point), kinds kept (unknown kinds become corner, reported), feather amount clamped to 0–0.5 (reported when clamped), older-layout numbers read as their later meaning (inferred, reported), duplicate ids renamed (reported), keys whose paths change topology (anchor ids differ) interpolate only the paths that match and hold the rest (reported partial).
- **Composition (research, BananaV's reading; not yet compared with a VEGAS render):** paths apply in order from 0 (or 1 when the first active path is negative); a positive path adds its coverage × opacity, a negative one subtracts it; the result is clamped to 0–1. Fill is even-odd; open, disabled and under-two-anchor paths mask nothing. **Feather** amounts are fractions of the picture's shorter side. **Apply to FX** (manual and research): the mask is placed with Pan/Crop after the post-Pan/Crop effects; off cuts the processed picture by the coverage; on mixes the picture before those effects with the processed one by the coverage; effects before Pan/Crop are never masked; with no post-Pan/Crop effect, Apply to FX changes nothing.
- **SandBox's own model where VEGAS's is not known:** feathering is a Gaussian over the filled shape whose reach r = amount × the shorter side (σ = r / √(2 ln 255)); Both is the blurred shape, Out = min(1, 2v), In = max(0, 2v − 1); anti-aliasing is exact horizontal coverage over 8 sub-rows; off means pixel centres.
- **Measured (THE EPICNESS OF FLIPPY; corrected in 0.2.3):** 7 masked events, each one keyframe at native time 0 with one closed, antialiased, positive path (id 0): **six** of 17 anchors (16 corner, 1 smooth) feathered both ways by 0.02 on track "Video 1", and **one** of 59 anchors (50 corner, 9 smooth) feathered out by 0.03 on track "Video 4", on an event whose Pan/Crop is animated (two keys). (0.2.2's notes described all seven as the 17-anchor shape.) Anchors are in source pixels (e.g. 154.1, 221.9). Every masked event in the file also carries effect records.

## Envelopes, markers, groups (measured)

Envelope: `0x08` kind, `0x18` point count, `0x34` point stride (default `0x38`); points (`0x00` time, `0x08` value f32, `0x0C` curve). Since 0.2.2 track envelopes are applied: kinds (research: BananaV's reader and its VEGAS samples) 0 audio volume (linear gain, 1 = 0 dB, up to 2 = +6 dB), 1 audio pan (−1 … 1, read as left … right like the track pan; the corpus's four pan envelopes are all at the centre, so the sign is not exercised), 29 video composite level (0 … 1), 31 mute (1 plays, 0 muted; discrete). Curve numbers as fades: 0 hold, ±2 fast/slow, ±4 smooth/sharp, others linear (scan.veg's envelopes use 4). Other kinds are noted on the track and reported. Event envelopes stay reported (noted on the event). Marker: `0x08` time, `0x10` length (regions), `0x1C` flags, label (length `0x20`); markers are imported, regions reported. Group: `0x08` count, ids (u64) from `0x10`, matching event ids.

## Track switches and audio track settings (0.2.2)

Track header `0x04` flags: bit 0 is the track's Mute (research: BananaV's tests read it from VEGAS samples saved with a muted track); SandBox applies it (**inferred**: no corpus track has it). Other bits seen: `0x10` (one track in three projects) and `0x100000` (two tracks of scan.veg); their meanings are unknown, so they are kept as a note and reported, never applied. Solo is not found in the header. The audio track settings item's word at `0x1FC` is read as Invert Phase (research; all zero in the corpus). The track's pan type is not stored where SandBox reads; imported pan uses Balance 0 dB (reported as inferred).

## Track Motion (0.2.2)

The track's motion lists (`TRACK_MOTION` and the parent motion list) hold a 36-byte header (`0x08` flags: `0x08` 2D Shadow on, `0x10` 2D Glow on; `0x14` the frame aspect f64; `0x1C` the list count) and keys of at least `0xB8` bytes: `0x04` curve i32, `0x08` time i64 (100 ns), then four 4×f64 vectors — `0x10` the rotation centre, `0x30` the position, `0x50` the half extents (scale), `0x70` the rotation (z in radians) — and `0x90` a fifth vector (3D, not read), `0xB0` smoothness. Halo keys (Shadow, Glow) are at least `0xD8` bytes: `0xB0` colour (BGRA, f32), `0xC0` blur, `0xC8` intensity, `0xD0` smoothness. Units: half the frame height is 1 (x scaled by the aspect). **Layout research from BananaV** (format facts only); SandBox's conversion (frame fractions, y up, signed sizes for flips, angles counter-clockwise) is its own and reported as inferred. scan.veg's one Track Motion record is the identity box with an invisible 2D Shadow (intensity 0), so it changes nothing.

## Track compositing (measured, 0.2.1)

The video track settings item holds the compositing mode at `0x64` and the level at `0x68`. Mode `0xFFFFFFFF` (−1; four tracks of THE EPICNESS OF FLIPPY) carries a 16-byte class GUID right after the level, at `0x6C`, where other modes hold zeros: `{C8C5F00A-EA00-429D-8611-9B07E90692D1}` on all four. This is read as VEGAS's Custom compositing mode with a compositor plug-in. The plug-in's identity is unknown (no OFX id; no settings chunk was found in the track) and no compositor plug-in is implemented: SandBox uses Source Alpha, keeps the class as a native record and reports it.

**0.2.2 research outcome:** the four track blocks are `0xB4` bytes each: mode −1, level 1.0, the class at `0x6C`, nothing else non-zero; no other chunk of the file names the class or holds compositor parameters. BananaV `b90f413` reads compositing modes 1, 2, 3 and 12 and treats every other number, −1 included, as Source Alpha; its compositor implementations (Displacement Map, Height Map, Bump Map) carry OFX-style identities, not this class. A web search for the GUID found nothing. The compositor stays unidentified: preserved and disclosed, never guessed.

## Research notes (0.3.4)

VEGAS 5's Audio Track FX list is under "Audio plug-in chains" above. The rest is a census of event records in the projects at hand (VEGAS 5: 1,796 events; the four older corpus projects; none of it compared with VEGAS's interface, since no project that changes one switch at a time exists here).

- **Event header flags (`0x04`).** `0x30010100` on nearly every event of every version; `0x200` on normalized audio events (with the gain in the `0x48` record); `0x10` on one event of each project. No meaning is claimed for the other bits: a value other than the usual one is kept with the event (`native.flags`) and shown in Event Properties under what the file said. Mute, Lock, Loop and Invert phase are therefore **not** read from a `.veg` yet; which bits they are needs a project per switch.
- **Audio method (`0x0C`).** 0 and 2 in VEGAS 5; 2 and 3 in VEGAS 8 (both with pitched events); 2 in Pro 11 and 12, with 1 in the word read as lock-to-stretch and 8 in the flags. MAGIX's scripting documentation names the methods (Classic, Acid Style, Elastique, None) without numbers. So the number is kept and shown as a number ("Imported method: number 2"), and which method it is stays unknown. What follows the pitch in the 0x28 layout (12 bytes; the word at record offset `0x24` often 1) is kept as hexadecimal text: perhaps the stretch attribute and the formant shift.
- **Video flags (`0x04` of the video record).** `0x201` usual; `0x100` unknown; bits read are `0xE81` (Maintain aspect ratio, the resample modes). Undersample is an f64 at `0x78`: which source frames VEGAS shows at a given rate is **inferred** (each kept frame held until the next).
- **How long a subclip is.** The second field is its length: VEGAS's scripting interface makes a subclip of a start, a length and a direction, and a take's time before and after its place (`0x10`, `0x18`), at the event's rate, add up to exactly that length for the one in the corpus (65.334 + 49.416 = 114.75 s). That one starts at 0, where a length and an end are the same number, so the import checks every other subclip against its takes and takes the field for an end only where all of them say so. An event longer than its subclip repeats it in VEGAS while the event's Loop switch is on, which it is by itself; the switch is not read (above), so such an event is imported with Loop on and reported (**inferred**).
- **Subclips.** Every subclip entry with a range becomes one in Project Media, played or not, in the file's order, named by the first take that plays it (the entry has no name of its own here). One reversed subclip occurs (THE EPICNESS OF FLIPPY). Entries whose range could not be read are reported.
- **Takes** of one event may be a subclip and the whole file, forward and reversed: each take says which.

Native files that would settle these: one project per switch from one VEGAS; stretch attributes one at a time with a render; projects from VEGAS 4, 6 and 7; an audio track with a bypassed effect in VEGAS 5.

## Research notes (0.2.8)

Evidence of this round: VEGAS's renders of THE EPICNESS OF FLIPPY ("TEOX") with fredcrazy.mp4 in place of its media (TEOX¹) and with that render in place of it (TEOX²); SandBox 0.2.7's renders of the same two (the owner's, Chrome on Windows); the corpus's seven `.veg` files; a timing oracle made with ffmpeg (`make_media.sh`). Every figure comes from `compare_reference.py` or `check_v028.py`.

- **Common source first.** Given VEGAS's own TEOX¹ as the media, SandBox 0.2.7 already reads it as VEGAS does: TEOX² at picture median 32.6 dB and sound at VEGAS's file priming exactly, as for TEOX¹ from fredcrazy. Comparing the two editors' chains end to end mixes up what each was given with how each read it; a common source separates them.
- **A take's place, near a frame.** The places in their media that picture events start from (take offsets) carry the rounding that splits and slips add up, as event edges do: in the corpus 0.1 to 0.33 µs either side of a project frame, never between 0.4 µs and a frame's middle (TEOX 117 of 671, New MAD VEG 3 Remake 64, X Goes Crazy 140; X Goes Crazy's other 64 and scan's 886 are mid-frame). VEGAS reads such a place as the frame boundary: with media of the project's rate, the 46 TEOX² frames shown by events 0.13 to 0.33 µs before a boundary match VEGAS's render once the place is on it (5.2 → 28.7 dB and so on), none gets worse; placed on the next frame instead, 76 get worse. It is not a rounding of every position: read at the nearest frame, the first generation (a 23.976 fps clip, mid-frame positions everywhere) falls from mean 28.30 to 26.95 dB. Picture places within 20 µs (`EDGE_UNITS`) of a frame are now that frame; sound keeps its place to the tick (0.33 µs is a sixtieth of a sample).
- **Subclips are not looped.** TEOX's reversed subclip of Flippin' Burgers is `[0, 114.75 s)` (`META:\SubClip\…[0][1147500000][1]`), longer than the file (82.2 s); its events read it 49.4 s into the file. With a shorter replacement (30.9 s, 34.1 s) VEGAS shows black and plays nothing for those events, in both generations, while every other event goes round the shorter file. VEGAS keeps the subclip as it was when its media is replaced (its peak file for the reversed render is named `…-0-1147500000-1.sfk`). Read: events of a subclip do not repeat looping media; past the end of the file there is nothing. Measured on a reversed subclip; forward ones are read the same way (inferred).
- **Where AAC starts, by layout.** VEGAS's renders: an audio edit list starting at 0 over the whole stream, and the sound 2112 samples in: VEGAS reads them from sample 2112 (TEOX² from VEGAS's TEOX¹ agrees to the sample). fredcrazy.mp4: no audio edit list, 2112 samples in (0.2.6). SandBox 0.2.7's renders from Chrome on Windows: no edit list and **no** encoder silence (the sound matches the mix at lag 0, correlation 0.989), (Mediabunny 1.66.5 measures each browser encoder's delay with an impulse and writes an edit list when that puts the first packets before zero; the owner's render has none, so the sound it decodes to starts at the first sample. Why Chrome's Windows encoder ends up there is not established.) Read with VEGAS's 2112, such a file loses 44 ms of sound, once per generation. Nothing standard tells it from fredcrazy.mp4; VEGAS presumably reads it with the same 2112 (not rendered yet). Since 0.2.8 SandBox's AAC renders begin with 2112 samples of silence and say so in their edit list: a reader that honours edit lists (SandBox, ffmpeg, browsers) starts at the first sample, and one that skips 2112 regardless lands on the same sample. *Open:* whether VEGAS honours an edit list's start, and does so instead of or on top of its 2112 — the three files of the 0.2.8 oracle kit answer it.

## Research notes (0.2.7)

All five owner projects now have a VEGAS render (CoolVEGReplace 1280 × 720 at 24000/1001; New MAD
VEG 3 Remake 1920 × 1080, scan 1280 × 720, THE EPICNESS OF FLIPPY ("TEOX") 1920 × 1080 and X Goes
Crazy 1280 × 720, all at 30000/1001). Every figure below comes from `compare_reference.py`
([reference-comparisons.md](reference-comparisons.md)); none is fitted to one project's names,
event numbers or positions, and each rule was checked on a controlled project and on an unrelated one.

### Framing

- **Adjust source media.** VEGAS fills the frame with media whose shape is within 3 % of the
  project's by cropping them, not letterboxing: X Goes Crazy's 624 × 352 clip in a 16:9 frame uses
  its first 351 rows (fitted mapping 38.3 dB against 32.6 cropped centrally and 30.9 stretched).
  Events without Maintain aspect ratio use the whole picture. SandBox: `settings.placement:
  'vegas'` for projects from VEGAS (`pancrop.ts`, `adjustedSource`).
- **Replaced media.** The Pan/Crop box follows the shape of the media read, with Maintain aspect
  ratio on or off (X Goes Crazy, both kinds of event): imported events carry `panCrop.fit: 'stretch'`.
- **Pixel edges.** An upright picture's first and last pixels lie on the first and last it
  covers, as VEGAS's scaler puts them (an untouched frame of scan's render: 48 dB so, 41 dB edges on edges).
- **Pan/Crop:** the rotation centre (`px`, `py`), Smoothness and Stretch to fill frame are read;
  the spline is BananaV's reading, not compared with a render here.

### Track FX after the Composite point

A track's chain has two lists: `1AF0E4E5-6E7F-11D2-8705-00C04F8EDB8A` (before the Composite point,
on the track's own picture) and `20E4E6B9-4EEE-4D5A-9EDF-2E7AAC9672F4` (after it, on the picture the
track and everything below it make). Positions count the Composite point between them. SandBox keeps
the second as `track.postEffects`. A compositor plug-in in the second list (Displacement Map) is the
track's compositing.

### Transitions

- An edge's transition records are in the event's video header; an edge can hold more than one
  record: all are kept, the first is drawn.
- OpenFX transitions are named `com.vegascreativesoftware:<name>` (older: `sonycreativesoftware`);
  seven older ones by class: Portals `5856937C-3603-4378-83CF-889423820F39`, Venetian Blinds
  `BF8EF6DA-4ED5-4F9C-B549-919490F88B2F`, 3D Cascade `F4D82040-D40F-44AD-BB24-6AAB29DC21F1`, 3D Fly
  In/Out `573FA5A1-F314-4539-9BB1-77FA92D4E7CD`, 3D Shuffle `E38B2B4A-BA99-4F67-B533-1997297850DD`,
  3D Blinds `C843A552-AAEB-411C-8481-CF4C52A336E3`, Gradient Wipe `E97A8331-D099-440D-AAC5-9B7CC856AE9F`.
  Settings by their names; a record of VEGAS's own with no names uses the factory preset it names.
- **Progress envelope** (kind 200): points in millionths of the fade. The fade-in's are in the
  event's envelope lists (`eventEnvelopes` and `3277F926-B5D3-40A1-8203-0EE5FA443F4A`), the
  fade-out's in `EF72046C-3A19-40E8-B7E1-56BA79A825ED`. SandBox: `transition.progress`.
- No project here has a transition with a VEGAS render to compare its drawing with: the drawings
  are SandBox's own and reported as inferred.

### Sound

- **Loops repeat by whole samples.** VEGAS repeats a looping file's sound every
  round(period × rate) samples: scan's 30.8641667 s at 44.1 kHz is 1,361,110 samples, 23 samples
  late after 89 repeats otherwise. Seconds 0–1 of scan: correlation 0.516 → 0.999 (`audio.wholeLoop`).
- **ExpressFX Distortion:** hard clipping cuts at max(10⁻⁵, 1 − slew) and divides by it, so slew 1 is
  the sign function (CoolVEGReplace seconds 8–10: −11 dB → +0.6 dB of VEGAS's level).
- **ExpressFX Chorus:** the first voice starts 1,345 samples (28.0 ms) after the dry sound: base
  20 ms, depth × 20 ms. Further voices are BananaV's cascade, not confirmed.
- **Flange:** 1 ms × (1 + depth × sin), both channels in phase, fed back by half, levels 0.81 and
  0.855; the oscillator starts with the event, not with the project (seconds 16–19 of
  CoolVEGReplace: 0.08 → 0.76–0.87).
- **A fade-out after pitch shifting** in scan behaves as if about 1.3 times longer than its length
  (cost 0.08 against 0.34 for the stated length). Found, not implemented: one place only, and no
  controlled project yet separates it from the shifter's own latency.
- **AAC encoder priming.** VEGAS's AAC files start with 2112 samples of priming at 48 kHz (44 ms);
  comparisons remove it from VEGAS's file. It is not a property of the project, and no event is moved for it.
- Time-stretched sections (élastique) keep spectrum and level but not wave form.

### Missing plug-ins

On renders of two projects (CoolVEGReplace and THE EPICNESS OF FLIPPY) VEGAS applies an event's
effects up to a plug-in it does not have and none after it. SandBox's default (policy A) leaves the
missing one out and applies the rest; policy B (`settings.chainStop`) ends the chain there, for the
plug-ins the person names in Project Properties. It is never switched on by an import or by
Re-evaluate. Media, track and output chains are not affected (no render shows them stopping).

### NewBlue and the remaining unidentified classes

NewBlue's legacy plug-ins (Motion Blur, Dream Glow, Zoom Blur, Wiggle, Earthquake …) store private
settings records with no names. Their layouts are not established in 0.2.7: TEOX holds them, but
its render alone does not show whether the VEGAS that made it had them installed, no controlled
project with one exists here, and SandBox does not execute their binaries. They stay kept and
reported, and Project Properties lists them among the missing plug-ins. The same
holds for `{4F0EAA90-82B6-11D8-9DB5-000000000000}` (CoolVEGReplace), `{2246E033-7543-42B7-AE6C-AF60237216FA}`
and `{8EFD2490-1362-4EE2-90F1-158ED2EA24AC}` (TEOX): in no plug-in list known here; VEGAS's render
treats them as missing (the chain ends there).

### Master FX, tempo, automation, interpolation, undersampling

The reader finds no Master FX chain, master automation or undersampling (every event's undersample
value is 1, none) in the seven projects here. The tempo is read (New MAD VEG 3 Remake: 150 bpm, the
others 120) and goes to the ruler and to tempo-synced effects since 0.2.5. Master FX, automation and
undersampling could not be established without a sample; they stay in the 0.2.8 inventory.

## Research notes (0.2.6)

Evidence of this round: the owner's VEGAS Pro 18 renders of New MAD VEG 3 Remake and THE EPICNESS OF FLIPPY ("TEOX"), both with `fredcrazy.mp4` (624 × 352, 23.976 fps, AAC) in place of every media file and looped; lossless frames of TV Simulator Research at 59.94 fps; the owner's controlled Deform project. With the same clip SandBox draws the same moments, so TEOX, 636 of whose events last one frame, became a test of nearly every legacy effect. BananaV (`b90f413…`) gave the arithmetic of many effects; what the renders confirm or correct is said per item.

### Time and place

- **A take's offset counts in the event's own time**: the media is read at (offset + time) × rate, not at offset + time × rate (VEGAS 8, 11 and 15 files; 0.2.0 to 0.2.5 read it unscaled). Confirmed on the rated events of New MAD VEG 3 Remake.
- **Looping repeats by the picture's length** (740 frames, 30.864 s), for the sound too, although the clip's sound is 0.13 s longer.
- **AAC starts 2,112 samples into the file** where the file does not state its encoder delay: VEGAS does not trim it (one file; inferred for others). VEGAS's own MP4 renders start their sound 2,112 samples late: 44 ms.
- **Pictures just off their frame.** One-frame events placed one after another are 333,667 or 333,668 units long where a frame is 333,666.67, so their starts drift: up to 11 µs in TEOX and X Goes Crazy and CoolVEGReplace. VEGAS shows an event on the frame it stands for although it starts 0.1 to 0.4 µs after that frame's time: of 55 such events that can be told apart in TEOX, 46 are where SandBox 0.2.5 had them one frame later, 6 fit both, 3 neither. Picture edges within 20 µs of a frame are read as that frame, and a fade that short as none. *Open:* where VEGAS shows a picture that starts a tenth or a half of a frame late; no render has one.
- **Media of another shape** in an event without Maintain aspect ratio fills what the old picture filled (Pan/Crop follows the new shape). With it, the new picture is fitted inside.
- **Event video flags** (`BananaV`'s reading, confirmed on the corpus's counts): 0x1 keep aspect, 0x100 reduce interlace flicker, 0x200 Smart resample, 0x480 frame blend, 0x800 optical flow; without any of the last three, resampling is off. Smart resample is a linear mix of the two neighbouring source frames by the time between them.
- **Envelope 202** is the velocity envelope (one project event); 200 is a transition's progress.

### Video levels

Projects saved before VEGAS Pro 18 open there as *Legacy 8-bit (video levels)*: a video's 16–235 is not spread out, effects, fades and compositing work on it, and it leaves as it is. Measured on TEOX: thresholds of 0.77, 0.64 and 0.4 flip at 212, 171 and 100 of 255 (16–235 arithmetic: 210.0, 171.4, 100.1; full range: 196, 163, 102), and the output of Color Curves' "Infrared" fits its stored curves with an error of 3.8 of 255 at video levels and 37.7 at full range. Every file here stores pixel format 28 (8 bits); which of the two 8-bit formats a Pro 18 project has is not known to be stored anywhere, and the two here (Deform, TV Simulator) render at full range, Pro 18's default. Rule: 28 and older than Pro 18 means video levels. *Inferred:* that stills and generated media keep 0–255 there.

### Color Curves

The order red, green, blue, alpha and the Bézier handles are confirmed (see above). Handles may reach past the graph (0.2.2 to 0.2.5 cut them at ±1). Two records have keyframes (CoolVEGReplace three, TEOX two); each holds whole curves. How VEGAS moves between curves with different points stays inferred: the TEOX event is under two NewBlue effects.

### Effects compared with VEGAS's render

Mean PSNR over the events that have the effect alone (after their Deform), at 480 × 270, H.264 noise included; an untouched picture reaches 29 dB.

| Effect | Events | 0.2.5 | 0.2.6 | What VEGAS does |
|---|---|---|---|---|
| Swirl (legacy) | 9 | 11.0 | 28.3 | turns by 15 × Amount × (1 − r)² radians, r in the ellipse of its size; its center counts **down** from the middle (two events) |
| Spherize (OFX) | 10 | 11.3 | 31.3 | reads 1 − 0.8 × Amount × cos(90° × r) of the way out; Center's 0–1 reaches half a frame past each edge |
| Gradient Map (legacy) | 11 | 10.0 | 26.9 | a spline through the colors (BananaV); transparent parts take the first color |
| Cookie Cutter (OFX) | 2 | 9.2 | 22.8 | sizes on the frame's diagonal; each repeat is a frame of its own size, so circles stay round at 4 × 3 (BananaV squeezes them) |
| Border (legacy) | 1 | 9.6 | 24.6 | Beveled at size 1 is a pyramid; the color is blue, green, red, alpha |
| Bump Map (OFX) | 2 | 7.2 | 23.2 | BananaV's light (the two also have a NewBlue blur) |
| Lens Flare (OFX) | 1 | 10.8 | 23.6 | the light counts from the middle, edges at ±1, up positive; BananaV's tables, its own ray lengths |
| Newsprint (legacy) | 15 | 4.9 | 17.4 | the grid lies dot on dot; small differences in dot size count much here |
| Threshold (legacy) | 6 | 8.4 | 20.9 | each channel against the threshold at video levels |
| Soft Contrast, Light Rays | 8, 8 | 15.9, 21.4 | 25.7, 26.6 | as 0.2.5 reads them, at video levels |
| Mirror, HSL, Gaussian Blur, Invert | 12, 2, 2, 57 | 12–18 | 28–31 | unchanged arithmetic |
| Wave, then Threshold | 1 | 8.9 | 21.1 | BananaV's: "vertical" waves move rows across |
| Convolution Kernel | 5 + 10 | 9–17 | 20 | the neighbours are pixels of the full frame: compare at full size |
| Deform alone | 335 | 15.8 | 29.4 | |

The whole render: mean 13.4 → **24.6 dB**, median 11.9 → **27.3 dB**. What remains are the NewBlue effects, pixel-sized kernels and the events below.

- **TV Simulator** (lossless frames): every control's arithmetic measured; formulas in `core/effects026.ts`. Its noise differs from render to render in VEGAS itself, so tears and static agree in their statistics only.
- **An effect whose plug-in VEGAS does not have ends the chain.** In the owner's VEGAS the classes `2246E033` and `8EFD2490` are missing: the three events with effects after one of them show none of those (30.6, 26.1 and 21.9 dB without them; 8.0, 7.3 and 6.4 with them). SandBox does not imitate this: it draws the effects it has, which is what the project asks for, and lists the unidentified one.
- **`2246E033`**: u32 100, four bytes that mean nothing, nine f64 (0.5, 0, 0.5, 1, 0.5, 0.5, 0.8, 0.5 and one that differs, 0.65 to 0.9), u32 1. **`8EFD2490`**: the same head and a color in between (−10, 0.3, 0.8, 0.8). **`4F0EAA90`**: 32,770 bytes, mostly zeros. None is identified; none is in BananaV or the public lists.

### Sound

- **Pitch Shift with Preserve duration, mode "Drums (tiny echo)" (A19).** 249 pairs of events with and without it: the sound at tape speed for 25 ms, then 25 ms of crossfade into the next piece, which starts within a quarter hop of its even place. Where exactly VEGAS joins is not reproduced (2 of 13 looked at agree). Whole events agree with VEGAS's at a correlation of 0.87 (0.2.5: 0.19).
- **What an Audio Event FX makes longer than the event** is still in the sound the next whole piece reads; a raised sound goes on in its media past the event's end.
- **Stretch method 2** (all 99 rated audio events of New MAD VEG 3 Remake) keeps the pitch: spectra agree at 0.94 to 0.96. The stretch itself is SandBox's, not VEGAS's, so wave forms differ.

### Still open

- **Displacement Map** `A0EA25A6` in a Track FX chain, unchanged: no render of CoolVEGReplace exists.
- **Regions, Master FX, effect automation, OFX Bézier keys, the project's tempo:** no project here has any; nothing new is known.
- **NewBlue** (67 events): kept. Their classes are identified, their arithmetic is NewBlue's own and is not imitated.

## Research notes (0.2.5)

Evidence: the owner's controlled project `Deform Research.veg` (VEGAS Pro 18: twenty events of one picture, one control moved at a time) with VEGAS's own render of it and the original picture; the corpus, now with `New MAD VEG 3 Remake.veg` (VEGAS Pro 15); BananaV's tables for four more audio plug-ins (facts only).

### Legacy Deform `{F4205AB4-E8C1-468F-9AD2-4FEB8DF04538}`: layout established

112 bytes, little-endian. Every field below was isolated by the controlled project unless marked.

| Offset | Type | Field |
|---|---|---|
| `0x00` | f64 | Amount, −1 … 1 |
| `0x08` | u32 | Center image (0 or 1) |
| `0x0C` | 4 × f32 | Background color as **blue, green, red, alpha**. A red one stores 0, 0, 1, 1 and a green one 0, 1, 0, 0.54; a blue one was not available, so the order as a whole is **inferred** (it is VEGAS's order in every other color record) |
| `0x1C` | 4 bytes | Padding before the 8-byte numbers: whatever was in memory. These are the "anomalous background values" of TEOX; all 686 of its background colors are 0, 0, 0, 0 |
| `0x20`, `0x28` | f64 | Shear horizontal, vertical |
| `0x30` … `0x48` | f64 | Squeeze top, bottom, left, right |
| `0x50` … `0x68` | f64 | Curve top, bottom, left, right |

- **Precedence.** A record with keyframes plays its keyframes, each a whole 112-byte record; the ordinary settings beside them are the last edit. Event 20 of the controlled project has +1 there, −1 in the key at 0 and +1 in the key at 0.968 s (curve 0, linear); 475 of TEOX's 686 records differ from their key at 0. A key that cannot be read is never replaced by the ordinary settings.
- **Reading.** Numbers outside −1 … 1 or a Center image other than 0 or 1 refuse the record (it stays kept). A background that is not a color gives transparent, reported, with the shape still carried; nothing is clamped into a visible color.
- **Drawing (measured on the render).** The geometry of 0.2.2's Deform was right. What differed: VEGAS counts whole pixels (a pixel's centre is a whole number), fades to the background within a pixel of the picture's edges, and, except for a pair of equal squeezes, averages the source along the pixel's horizontal and vertical line (a step of one source pixel each). Luma PSNR against the render, event by event, 0.2.2's Deform → 0.2.5's (the app's own frames, `check_v025.py` part A): see [status.md](status.md). The undeformed events give 41–54 dB, the codec's own noise.
- **What the render does not show:** a background color (no event has both a shape and a color), a negative Amount with a shape, several controls at once, Center image off with a squeeze or on with a curve, and a moving shape (event 20 animates Amount with no shape set). Which condition makes VEGAS read one point per pixel instead of averaging is inferred from two kinds of events.
- **Corpus:** TEOX 685 events and the Video Output (673 of the kinds the render has, 13 combined or negative), X Goes Crazy one on a **track** ("Compress Vertically" at 0.24999).

### Other legacy records read since 0.2.5 (all **inferred**, none compared with a render)

| Class | Bytes | Fields |
|---|---|---|
| Swirl `B3A8C4CF`, Pinch/Punch `C8E20570` | 48 | f64 amount, f64 centre x, y (0 in all but two records; read as parts of the frame from its middle, y up), f64 scale horizontal, vertical, u32 proportional |
| Threshold `C3062BE8` | 4 | f32 level (0.4, 0.5, 0.6 in the "40 %", "50 %", "60 %" presets) |
| Wave `EC1A2314` | 48 | f64 vertical waves, horizontal waves, vertical amplitude, horizontal amplitude, vertical phase, horizontal phase (radians) |
| TV Simulator `B892D510` | 64 | f64 detail zoom, aperture grill, interlacing, line sync, vertical sync, scan phasing, phosphorescence, static |
| Light Rays `1EF9E213` | 104 | f64 source x, y, sensitivity, strength; u32 bound at `0x20`; f64 radius x, y, feather, tint red, green, blue, blend, noise |
| Gradient Map `300F2F5F` | 304 | f64 blend, u32, u32 color count, then 32 bytes per color: 4 × f32 blue, green, red, alpha; f64 place; f64 (1.0, unknown). Stored in the order they were made, not by place |
| Soft Contrast `0065ED0E` | varies | u32 length, then XML `<Softlight>`: Stretch, Strength (Contrast), Diffusion (half the control), LowTrim, HighTrim, Saturation and Hue (the tint), and `VignetteEffect` |
| Film Effects `D9A65BA3` | 280 | f64 grain, u32 grayscale, f64 tint amount, f64 tint blue, green, red; then 32-byte particle entries (three f64 and a switch) whose order and units are not established: **partial** |
| Newsprint `F32240A5` | 16 | f64 dot size, u32 type (0 in all 21 records, which VEGAS Pro 18 reports as Monochrome; other numbers are unknown), 4 bytes of padding |

TV Simulator in New MAD VEG 3 Remake is animated (three records, seven keys); its preset name "Reset to None" says nothing about its settings.

### OFX

- **Picture in Picture** (`com.sonycreativesoftware:pictureinpicture`, New MAD VEG 3 Remake): Location (2D, y up), Scale, Angle, Opacity. 64 instances: 32 at (0.16, 0.843) and 32 at (0.84, 0.843), all Scale 0.333, Angle 0, Opacity 1; after Pan/Crop; no keys. Later releases add modes whose parameters no project here shows.
- **Solid Color** (`…:solidcolor`): `Color` RGBA. The generator's own width and height (4096 × 2304 in a 1280 × 720 project) are now kept as the picture's size: its Pan/Crop, masks and effects before Pan/Crop are in its pixels. In New MAD VEG 3 Remake no event uses it (nor its legacy Text): both are only in the media list, and the report says so.
- **Starburst** (`…:starburstvelvetmatter`): all eleven controls map to SandBox's corrected Starburst.
- **Ids VEGAS Pro 18 lists** for the other new effects: `crop`, `levels`, `brightnessandcontrast`, `colorcorrector`, `chromakeyer`, `channelblend`, `blackandwhite`, `chromablur`, `sharpen`, `radialblur`, `testpattern`. No project here contains them, so their parameter names are unknown: a record is mapped only when every parameter it names is one of that effect's controls (reported inferred), otherwise it is kept.
- **One keyframe:** a parameter with a single key has that key's value at every time; used where it differs from the ordinary value, reported inferred (no corpus record has one).

### Native curve numbers

One enumeration serves Pan/Crop, masks, Track Motion and the legacy effects' keyframes: 0 linear, 1 hold, 2 slow, 3 fast, 4 smooth, 5 sharp (`veg/curves.ts`). Until 0.2.4 the legacy effects' reader had another order; the corpus's legacy keys use only 0 and 2, which both read alike, so no import changes.

### Master Bus (`72B8749D-14AB-4588-94A9-39343AEEF7CC`)

In the list `220D2BE4…`. `0x0C` u32: 2 is the Master, 7 the Preview bus. `0x18` and `0x20` f64: the two faders (linear). New MAD VEG 3 Remake has 0.7943282127… in both, −2.0 dB; the other five projects 1.0. `0x5C` u32: mute (BananaV's reading; 0 everywhere). Read and applied since 0.2.5 (**inferred**: left before right, and the mute). The plug-in chain and automation that follow are not read: every project has none; known plug-in classes found there would be reported.

### Audio (BananaV's tables, b90f413, facts only; no corpus record)

32-bit little-endian words after the 16-byte format GUID.

- **Amplitude Modulation** `FDB0D300-6F82-11D0-AEBC-00A0C9053912`: low-pass frequency, low-pass on, stereo pan (%), blend, amplitude (tenths of dB), frequency (mHz), wet, dry (tenths of dB), point count, points (0–1000, 0 … −100); word 73 bypass; 74 note, 75 multiplier (thousandths), 76 sync.
- **Simple Delay** `54F29260-79B1-11D0-AEBC-00A0C9053912`: multiple, time (ms), decay (tenths of s), delay out, dry out (tenths of dB), bypass, then note, multiplier, sync for the time and again for the decay.
- **Parametric EQ** `A8448720-96FD-11D0-AEBC-00A0C9053912`: style (low shelf, high shelf, band-pass, notch/boost), frequency (Hz), width (tenths of octaves), amount, output (tenths of dB), accuracy.
- **Gapper/Snipper** `3F901A20-79BE-11D0-AEBC-00A0C9053912`: frequency and length (ten-thousandths of Hz and s), fade (%), effect (0 gapper, 1 snipper).
- **Tempo sync** (Chorus words 13–15 and above): notes 0–17 from a 1/64 triplet to a dotted half, 18 measures. The note is applied at SandBox's project tempo; where VEGAS stores its project tempo is not established.

### Still open

- **Displacement Map** `A0EA25A6` in a Track FX chain (CoolVEGReplace; 48 bytes, four keys): a compositor class in an effect chain. Kept in its place, never moved into compositing.
- **`2246E033`** (8, 88 bytes) and **`8EFD2490`** (1, 160 bytes) begin with the number 100. No NewBlue record of the corpus does, so nothing ties them to NewBlue. **`4F0EAA90`** (1) holds 32,770 bytes, preset "Psychadela 2". All kept.
- **Pitch Shift with Preserve duration** (267): THE EPICNESS OF FLIPPY uses mode 19 ("Drums (tiny echo)") in all 264, −11 to +12 semitones, on events of one frame (33 ms) in the median, shorter than any stretch window; CoolVEGReplace uses mode 1 in three. SandBox keeps the mode and uses its own stretch. A VEGAS render of a few of them is what a closer match needs.
- **Regions:** the marker record holds their length and number; no project here has one. They import as markers at their start, with the length kept.

## Research notes (0.2.4)

Host evidence came from the owner's VEGAS Pro 18 inventory (`tools/vegas/SandBoxInventory.cs` version 1; the file stays private): plug-in names and UniqueIDs, the OFX parameter names, types and choice lists of the effects used in THE EPICNESS OF FLIPPY, the compositing mode VEGAS reports for each track, and occurrence counts per plug-in.

- **Custom compositor `{C8C5F00A-EA00-429D-8611-9B07E90692D1}`** (Flippy, 4 tracks): VEGAS Pro 18 reports these tracks' compositing mode as **Difference**; SandBox composites them as Difference at import and by Re-evaluate (keeping each track's level), reported "implemented, not compared with VEGAS renders". The track block stores no settings for it.
- **OFX vendors.** The corpus writes `com.sonycreativesoftware:<name>`, VEGAS Pro 18 reports `{Svfx:com.vegascreativesoftware:<name>}`. Both (and a bare name) are VEGAS's own; another vendor's plug-in of the same short name is not treated as VEGAS's.
- **OFX parameters (host-confirmed names, types and choice orders):** Cookie Cutter (Color RGB, Shape: Circle, Oval, Oval side, Rectangle, Diamond, Square, Triangle, Triangle right, Triangle upside down, Triangle left, Arrowhead ×4; Method: Cut away all but section, Cut away section; Feather, Border, RepeatX, RepeatY, Size, Center 2D, StereoscopicDepth), Unsharp Mask (Amount, Radius, Threshold), Lens Flare (LightColor RGB, LightPosition 2D, LensType: 35mm (9 elements), 105mm (23), 70-300mm (16), Standard (13), Sunburst (8); Tint, Intensity, Blend, Size, Perspective), Border (Type: Blurred, Beveled, Solid; Size, Angle, color RGBA, color_rgb), Newsprint (DotSize, Type: Color, Monochrome, Offset color), Gaussian Blur, Spherize, Bump Map, HSL Adjust, Mirror, Convolution Kernel, Color Curves, Invert. **From the corpus files only:** Radial Pixelate (Center, Type, Strength; Type 0 on its "Radial" presets), Pixelate (HorizontalPixelization, VerticalPixelization), Glow (GlowPercent, Intensity, Suppression, Color), Secondary Color Corrector (Chrominance, RotateHue, Saturation, Gamma, Gain, Offset, Alpha, ShowMask, InvertMask and Limit/EnableLimit Luminance, Saturation and Hue with Low/High/Smooth or Center/Width/Smooth), Sepia (Color, BlendingStrength, BlendingFalloff), Starburst (Threshold, Brilliance, Strength, Radius, Points, CenterBurst, Aspect, Orientation, SoftenEdges, ReduceFlicker, EffectOnly). Mapped since 0.2.4: Cookie Cutter, Radial Pixelate, Unsharp Mask (negative amounts occur), Pixelate, Glow, Secondary Color Corrector, Sepia, Lens Flare, Border; units are SandBox's scales where VEGAS's are not established (reported per effect). Starburst's controls do not correspond to SandBox's: identified, kept.
- **Legacy Border `{7F6B9FB2…}`:** VEGAS Pro 18 reports Flippy's one instance as its OFX Border with Type Beveled, Size 1, Angle 240. The 28-byte record (and its time-0 keyframe) holds int32 1 (Beveled in the OFX order), float32 1.0, float32 240.0, then four float32 colour components (0.737, 0.147, 0, 1). Mapped; the colour's component order is inferred.
- **Newsprint `{F32240A5…}` (inferred):** Flippy has 21 records of this class, all on events, preset "Newspaper"; VEGAS Pro 18 reports 21 OFX Newsprint instances in the same project, all on events, and its representative Dot size 0.254 is exactly the first record's leading float64 (the 21 hold 0.186–0.318). VEGAS converts other legacy classes the same way (Invert: 87 ↔ 87; Border: 1 ↔ 1). The record is 16 bytes: float64 dot size, int32 0, then 4 bytes that vary like an address; the Type is not decoded (VEGAS reports Monochrome; the next field is 0). Identified, kept, not rendered (SandBox has no Newsprint; a 0.2.5 candidate).
- **Legacy classes VEGAS Pro 18 lists under their own GUID** (no parameters readable): Deform (686 in Flippy: 685 events and the output), Swirl, Light Rays, Soft Contrast, Threshold, Gradient Map, Wave, TV Simulator and the NewBlue classes (Zoom Blur, Motion Blur, Film Camera, Warp, Dream Glow, Film Pro, Film Damage, Spin Blur, Ripple, Shear Energy, Earthquake). Their names are now host-confirmed; their settings layouts are still unknown (kept, not rendered). `2246E033` (8) and `8EFD2490` (1) do not appear in VEGAS's list at all (no correspondence claimed).
- **Deform:** unchanged since 0.2.3 (the 16-bit slider encoding of its ten values is established; their order is not). No new controlled sample was available; the collection request is in `tools/vegas/README.md`.
- **Test Pattern `{C55DDAF9…}`:** the generator's settings are one int32. CoolVEGReplace's three Test Pattern media store **5** with VEGAS's preset "Gradient" (it is the ninth preset, so the number is not the preset index). Only 5 → Gradient is mapped (inferred); other numbers stay unsupported.
- **Legacy compositors** Displacement Map `{A0EA25A6…}` and Height Map `{784AC605…}`: names from the list; settings layouts not established. CoolVEGReplace has one Displacement Map record in a **Track FX** chain (48 bytes: two float64 1.0, then int32 0, 2, 1, 0, 1, 1, 1, 0; preset "Red Shifts Horizontally, Green Shifts Vertically"); it stays where it is, kept, not moved into compositing.
- **DirectX audio layouts** (BananaV's tables, b90f413; 32-bit little-endian words after the 16-byte format GUID): Reverb `{607682E0…}` dry, reverb, early (tenths of dB), mode, style, decay (tenths of s), pre-delay (ms), bass cut, bass frequency, high cut, high frequency, bypass; Smooth/Enhance `{9E3E4540…}` operation, bypass; Chorus `{28D9F1E0…}` input, dry, chorus out (tenths of dB), size, feedback (%), invert, delay (tenths of ms), rate (mHz), depth (%), attenuate, frequency, invert feedback, bypass, period, multiplier (thousandths), tempo sync; Vibrato `{D6802BA0…}` blend, semitones (hundredths), frequency (mHz), output (tenths of dB), point count, points (0–1000, −100–100), bypass at byte 276; ExpressFX Delay `{00000001-0F56…}` mix (thousandths), delay (tenths of ms), decay (thousandths); ExpressFX Chorus `{00000000-0F56…}` size, rate (mHz), depth (%), mix (thousandths); ExpressFX Flange/Wah-Wah `{00000004-0F56…}` effect (0 flange, 2 wah-wah), rate (mHz, word 3), depth (%, word 4), mix (thousandths, word 7). Confirmed where the corpus holds VEGAS's defaults (Reverb −35/−20 dB, 2.5 s, 30 ms; Chorus −6/−4.4 dB, size 3, 40 ms). Every audio plug-in record of the four projects now maps.
- **Busses:** each project has a list `220D2BE4-7FD3-11D2-8718-00C04F8EDB8A` holding an output-device chunk (`F1FF1C46…`, "Microsoft Sound Mapper") and two bus chunks (`72B8749D…`) named "Preview" and "Master", each with eight float64 1.0 (gains), the device name and a few floats 1.0. All four projects have the Master Bus at its defaults and no Master FX, so which field is the volume, mute or an FX chain cannot be told from the corpus; nothing is read (collection request in `tools/vegas/README.md`). (Settled in 0.2.5, see above.)

## Research notes (0.2.3)

- **VegTips Video FX list** (`github.com/zzzzzz9125/VegTips`, MIT, `public/csv/videofx.csv` at commit `6da4dc89f564e39a1521ced5fda3de37fd990080`: names, groups and UIDs of the Video FX of a VEGAS installation). It confirms every name the 0.2.2 forum list gave and adds: VEGAS legacy (DXT) `C3062BE8` Threshold, `EC1A2314` Wave, `7F6B9FB2` Border, `BA0529A7` Chroma Blur; the legacy custom compositors `A0EA25A6` Displacement Map and `784AC605` Height Map (listed as Composite Mode FX); NewBlue's legacy plug-ins (group "NewBlue DXT") `11C9191D` Motion Blur, `DBB1EF99` Dream Glow, `26367F65` Zoom Blur, `65D82D1B` Film Camera, `ECCD97FA` Warp, `B0BE237A` Spin Blur, `A5D0E7A3` Film Pro, `58FA9B1F` Earthquake, `CED66F98` Wiggle, `0ABA150B` Film Damage, `C6001E1F` Ripple, `EF36937C` Shear Energy. SandBox uses these as **names only** (`catalog.ts`, source `list`); none is mapped. The list does **not** name the legacy Linear Blur `8DBE8301` (stays inferred), the legacy Invert `C3062BE7` (stays inferred), the Flippy compositor `C8C5F00A`, or `F32240A5` (preset "Newspaper"), `2246E033`, `4F0EAA90`, `8EFD2490` (stay unidentified).
- **Custom compositor `{C8C5F00A…}`:** still unidentified. The VEGAS Pro 18 manual names the bundled compositors as Displacement Map, Height Map and Bump Map; the list gives the legacy Displacement Map and Height Map classes and the OFX Bump Map, and this class is none of them. It may be a legacy Bump Map or a third-party compositor; nothing establishes either. The inventory script (`tools/vegas/`) lists the installation's compositors with their UIDs, which would settle it.
- **Legacy Deform `{F4205AB4…}`** (687 records: 685 events and the output in Flippy, one track in X Goes Crazy). New layout facts (measured on every record, `tests/research023.test.ts`): every instance has **exactly one native keyframe, at time 0, holding a full 112-byte copy of the settings**, and 446 records keep all-zero settings with the values only in that keyframe (so the keyframe, not the settings record, holds what VEGAS shows); word 1 is the integer 1 and word 2 is 0 everywhere; slot 3 is a 32-bit 0 and 4 bytes that vary like a process address (no setting); **slot 0 and the ten values in slots 4–13 are 16-bit slider positions**: each is exactly (n − 32767.5) / 32767.5 for an integer n in 0–65535. The order of the ten values is still unknown (non-OFX parameters are not readable by VEGAS scripts, a forum finding; only controlled samples saved by VEGAS can establish it, see `tools/vegas/README.md`). **Not mapped.** No modern OFX Deform appears in the corpus, and its parameter names are not established from a primary source (BananaV's own Deform uses its own names, which are not evidence); it is not mapped either.
- **OFX Bézier keyframes:** the corpus has none (all 83 OFX keys are interpolation 1, linear); the tangent storage is unknown, so the existing behaviour stands (Bézier keys become linear, reported).
- **Color Curves animation:** none of the 62 Color Curves records has keyed parameters (its curves live in one text parameter, which the OFX layout stores with no keys); nothing to carry; the editor stays static.
- **Pitch Shift automation:** the 708 Pitch Shift instances are Audio **Event** FX; the VEGAS manual describes effect automation for track (and bus) effects only, through the FX Automation chooser; no corpus record carries automation. Nothing to carry.

## Research notes (0.2.2)

- **Legacy plug-in names.** A public VEGAS forum list ("Plugin Missing – Common Numbering System?", vegascreativesoftware.info) names legacy video plug-in classes: `F4205AB4` Deform, `B3A8C4CF` Swirl, `C8E20570` Pinch/Punch, `D9A65BA3` Film Effects, `1EF9E213` Light Rays, `B892D510` TV Simulator, `300F2F5F` Gradient Map, `0065ED0E` Soft Contrast, `929DBBC0` Rays, `56122D6B` Glint, `B78CBE2C` Film Grain. SandBox uses these as **names** (reported "named by a VEGAS plug-in list; its settings are not read yet"), never as evidence of a settings layout.
- **`{F4205AB4…}` Deform (legacy)** (685 event instances and one output instance in THE EPICNESS OF FLIPPY): a 112-byte record, 14 slots of 8 bytes. Slot 3 is not a number: a 32-bit 0 followed by 4 bytes that differ between records (unused memory). Slots 4–13 are ten values in −1…1, matching the count of OFX Deform's squeeze (4), shear (2) and curve (4) parameters; slot 0 is signed (−1…1, amount-like). The order of the ten values could not be established from the corpus: "Compress Vertically" and "Add Sources" differ only in slot 0 and both have slots 8 and 9 at 1, and the other preset names are not reliable (VEGAS keeps a preset's name after edits). **Not mapped**: preserved and reported; SandBox's Deform (from the OFX parameters) is available for new work.
- **`{8DBE8301…}`** (214 instances in scan.veg): two f64 (angle 0, amount 0.05–0.1, the second animating in 18) — mapped since 0.2.2 to Linear Blur as an **inferred** identity (the shape matches OFX Linear Blur's Angle and Amount; no public source names the class).
- **Gaussian Blur and Linear Blur (OFX)**: parameters HorizontalRange, VerticalRange, R, G, B, A (Channels is the dialog's group) and Angle, Amount. The relation of VEGAS's range to a Gaussian's sigma (σ = max(0.6, (r + 1.5)/√(2 ln 255)), r = range × the longer side) is BananaV's measurement; SandBox's blurs are its own separable passes.

## Research notes (0.2.1)

- **`{F4205AB4-E8C1-468F-9AD2-4FEB8DF04538}`** (686 instances in THE EPICNESS OF FLIPPY on events and the output, one on a track of X Goes Crazy): native layout, a 112-byte settings record (fourteen f64; 445 records have all zeros except a word of 1). Its preset names include "Shear Vertically", "Bend Horizontally" and "Compress Vertically", which match VEGAS's Deform presets; the others ("Add Sources", "Add Sources Real", numbers) look like user presets. Hypothesis: VEGAS Deform (confirmed as the name by a public list in 0.2.2; the layout is still unknown).
- **`{8DBE8301-D9A5-4FD5-8901-1D8BF4D3A6C0}`** (214 instances in scan.veg, VEGAS 8): native VEGAS 8 layout, a 16-byte record of two f64: (0, 0.1) in 210 records, (0, 0.05) or zeros in the rest; 18 are keyed (the second value animating, e.g. 0.05 → 0 over 0.03 s). Identity unknown in 0.2.1 (see 0.2.2).
- **Animated Pan/Crop flips:** the corpus has one Pan/Crop key pair whose sign changes (CoolVEGReplace: a 0.1 × −0.3 box growing to 640 × 360 over 1.33 s). VEGAS stores flips as negative sizes and interpolates them; 0.2.0 switched the flip at the next key, showing the picture upside down for 1.33 s. 0.2.1 interpolates the signed size between keys whose flips differ, so the picture flips where the size passes zero (here after about 1 ms). Inferred from the storage; not compared with a VEGAS render.
- **Stretch methods** of rated audio (the event's method field: values 2 and 3 in scan.veg, 0 elsewhere) are still read as pitch-preserving (0.2.0's inference); SandBox's Preserve Pitch switch is the event's own and is on for imported events.

## Unknown

The two unknown curve numbers of the event `0x48` record; event flags other than normalize; native effect flags (`0x2C`) and the field at `0x30`; most of the video settings item; audio flags bit 0 (possibly invert phase; noted on the event); Track Motion's third vector and 3D parts; track header bits other than Mute; the legacy Deform record's value order (its encoding is known since 0.2.3); the Custom compositor class `{C8C5F00A…}` itself (VEGAS Pro 18 reports its tracks as Difference, which SandBox now applies; the class's own name is not listed); the Master Bus fields of the bus chunks; the legacy Newsprint's Type field; the mask feathering and anti-aliasing VEGAS uses (SandBox's model is its own); event envelope kinds; render templates. These are preserved where they belong to a record SandBox keeps, and reported.
