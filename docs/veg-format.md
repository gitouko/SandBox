# VEGAS project (.veg) — working format notes

What SandBox's importer (`src/core/veg/`) reads, where each fact comes from, and what is still unknown. This is a working specification for interoperability, written from SandBox's own reading of project files; it is not VEGAS documentation and it will change as more projects are examined.

**Evidence levels** used below:

- **Measured** — established on the owner's corpus (4 projects: VEGAS 8.0, Pro 11.1 ×2, Pro 12.0; 10,800 events; every record of every layout consumed exactly, see `tests/veg.test.ts`).
- **Research** — a fact stated by the open BananaV research project (`github.com/acasoq-web/BananaV`, revision `b90f41337eba58b8db03ee62f15e49c3faadf15e`), consulted for format facts only. **No BananaV code was copied, translated or vendored.**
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

Size `0x50`/`0x60`. `0x3C` media id; UTF-16 path at the structure's end (lengths of four texts at `0x24`, `0x28`, `0x2C`, `0x40`). Paths starting `META:\` are generated media; `META:\SubClip\{path} (n)[start][length][reverse]` is a subclip (fields in 100 ns; `reverse` `1` seen once). A generated media's generator follows its texts: a `0x224` record (`0x08` duration, `0x1C` name) and a `0xB0` stream record (`0x0C` width, `0x10` height, `0xB0` count) followed by the generator's effect record.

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

Since 0.2.1 three DirectX plug-ins are carried (Audio Event FX in chain order; on tracks Distortion and ExpressFX Distortion only). Their settings records are a 16-byte format GUID then little-endian 32-bit words; the word layouts are **from BananaV's tables** (revision `b90f413`, format facts only, no code copied), confirmed against the corpus where values are known:

- ExpressFX Distortion (`00000002-0F56-11D2-9887-00A0C969725B`): words 0–3 = distortion, slew, hard clipping, mix (thousandths). The corpus's `0, 1000, 1, 1000` is the "Mangle" preset.
- Pitch Shift (`ED1B4100-93BE-11D0-AEBC-00A0C9053912`): words 0 semitones, 1 cents, 2 accuracy, 3 preserve duration, 4 stretch mode (0 = A01), 8 anti-alias; words 6–7 hold an f64 that matches 2^(semitones/12) in the corpus (not read).
- Distortion (`39224540-6F92-11D0-AEBC-00A0C9053912`): words 0 low-pass on, 1 its frequency, 2 dry and 3 wet (tenths of dB), 4 slew on, 5 slew amount; word 8 the positive half's point count and from word 9 its points (input, output in tenths of dB); word 73 the negative half's count and from 74 its points; byte 552 of the record the plug-in's own bypass. The corpus's records are −60 dB dry with +24, +13.6 or 0 dB wet on the straight line (1,330 instances).

Other plug-ins stay preserved (not processed) and are reported.

## Pan/Crop (measured)

An inner 32-bit RIFF: `LIST EPCP` holding `EPCS` (`0x00` flags: bit 0 keep aspect, bit 1 fill; `0x2C`/`0x30` the media's native size), `LIST POSL` of `POSK` keys (`0x00` time, `0x10` curve, `0x14` width, `0x1C` height, `0x24` centre x, `0x2C` centre y, `0x34` angle in radians, `0x3C`/`0x44` pivot, `0x4C` smoothness), and `MSKL`/`KFRS` (masks, detected only). Negative width/height are flips. Keys are in the media's native size, which SandBox keeps as the event's reference when the media is replaced by a file of another size.

## Envelopes, markers, groups (measured)

Envelope: `0x08` kind, `0x18` point count, `0x34` point stride (default `0x38`); points (`0x00` time, `0x08` value f32, `0x0C` curve). Detected and reported, not applied. Marker: `0x08` time, `0x10` length (regions), `0x1C` flags, label (length `0x20`); markers are imported, regions reported. Group: `0x08` count, ids (u64) from `0x10`, matching event ids.

## Track compositing (measured, 0.2.1)

The video track settings item holds the compositing mode at `0x64` and the level at `0x68`. Mode `0xFFFFFFFF` (−1; four tracks of THE EPICNESS OF FLIPPY) carries a 16-byte class GUID right after the level, at `0x6C`, where other modes hold zeros: `{C8C5F00A-EA00-429D-8611-9B07E90692D1}` on all four. This is read as VEGAS's Custom compositing mode with a compositor plug-in. The plug-in's identity is unknown (no OFX id; no settings chunk was found in the track) and no compositor plug-in is implemented: SandBox uses Source Alpha, keeps the class as a native record and reports it.

## Research notes (0.2.1)

- **`{F4205AB4-E8C1-468F-9AD2-4FEB8DF04538}`** (686 instances in THE EPICNESS OF FLIPPY on events and the output, one on a track of X Goes Crazy): native layout, a 112-byte settings record (fourteen f64; 445 records have all zeros except a word of 1). Its preset names include "Shear Vertically", "Bend Horizontally" and "Compress Vertically", which match VEGAS's Deform presets; the others ("Add Sources", "Add Sources Real", numbers) look like user presets. Hypothesis: VEGAS Deform. Not confirmed (identity is never taken from preset names); not implemented; preserved.
- **`{8DBE8301-D9A5-4FD5-8901-1D8BF4D3A6C0}`** (214 instances in scan.veg, VEGAS 8): native VEGAS 8 layout, a 16-byte record of two f64: (0, 0.1) in 210 records, (0, 0.05) or zeros in the rest; 18 are keyed (the second value animating, e.g. 0.05 → 0 over 0.03 s). Identity unknown; preserved.
- **Animated Pan/Crop flips:** the corpus has one Pan/Crop key pair whose sign changes (CoolVEGReplace: a 0.1 × −0.3 box growing to 640 × 360 over 1.33 s). VEGAS stores flips as negative sizes and interpolates them; 0.2.0 switched the flip at the next key, showing the picture upside down for 1.33 s. 0.2.1 interpolates the signed size between keys whose flips differ, so the picture flips where the size passes zero (here after about 1 ms). Inferred from the storage; not compared with a VEGAS render.
- **Stretch methods** of rated audio (the event's method field: values 2 and 3 in scan.veg, 0 elsewhere) are still read as pitch-preserving (0.2.0's inference); SandBox's Preserve Pitch switch is the event's own and is on for imported events.

## Unknown

The two unknown curve numbers of the event `0x48` record; event flags other than normalize; native effect flags (`0x2C`) and the field at `0x30`; most of the video settings item; audio flags bit 0 (possibly invert phase; noted on the event); Track Motion records; envelope kinds; mask records; render templates. These are preserved where they belong to a record SandBox keeps, and reported.
