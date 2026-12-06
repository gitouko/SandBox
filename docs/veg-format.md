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

Effect identity: by OFX plug-in id or native class GUID only — never by preset name. Mapped: OFX `hsladjust` → HSL Adjust (parameters AddToHue, Saturation, Luminance), OFX `invert` → Invert (BlendAmount), native `C3062BE7…` → Invert (legacy; inferred from its single f64 setting, keyed in the corpus). Everything else is preserved as a native record and reported.

## Audio plug-in chains (measured, research for names)

A header (kind, version, plug-in class and name, two numbers, a WAVEFORMATEX with its extra bytes, a number), the plug-in count and a number, then per plug-in: class GUID, bypass word, name, the class again, the settings size (twice) and the settings. Names of class GUIDs (Track Compressor/EQ/Noise Gate, Sony effects) are from research. Chains are preserved, not processed.

## Pan/Crop (measured)

An inner 32-bit RIFF: `LIST EPCP` holding `EPCS` (`0x00` flags: bit 0 keep aspect, bit 1 fill; `0x2C`/`0x30` the media's native size), `LIST POSL` of `POSK` keys (`0x00` time, `0x10` curve, `0x14` width, `0x1C` height, `0x24` centre x, `0x2C` centre y, `0x34` angle in radians, `0x3C`/`0x44` pivot, `0x4C` smoothness), and `MSKL`/`KFRS` (masks, detected only). Negative width/height are flips. Keys are in the media's native size, which SandBox keeps as the event's reference when the media is replaced by a file of another size.

## Envelopes, markers, groups (measured)

Envelope: `0x08` kind, `0x18` point count, `0x34` point stride (default `0x38`); points (`0x00` time, `0x08` value f32, `0x0C` curve). Detected and reported, not applied. Marker: `0x08` time, `0x10` length (regions), `0x1C` flags, label (length `0x20`); markers are imported, regions reported. Group: `0x08` count, ids (u64) from `0x10`, matching event ids.

## Unknown

The two unknown curve numbers of the event `0x48` record; event flags other than normalize; native effect flags (`0x2C`) and the field at `0x30`; most of the video settings item; audio flags bit 0 (possibly invert phase; noted on the event); Track Motion records; envelope kinds; mask records; render templates. These are preserved where they belong to a record SandBox keeps, and reported.
