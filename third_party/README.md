# Vendored third-party source

Used only to build `src/audio/stretch/stretch.wasm` (the pitch shifter). The
files are unmodified copies of the upstream revisions below; SandBox's own
interface to them is `src/audio/stretch/stretch.cpp` (GPL-3.0-or-later).

| Directory | Upstream | Revision | License |
|---|---|---|---|
| `signalsmith-stretch/` | <https://github.com/Signalsmith-Audio/signalsmith-stretch> | `88061fd4eda56a2353c5d65c74aa3f4ccf76f9da` (2026-10-22; library version 1.3.2 in the header) | MIT, `signalsmith-stretch/LICENSE.txt` |
| `signalsmith-linear/` | <https://github.com/Signalsmith-Audio/linear> | tag `0.6.6`, `7bb1c8f36794d6980080ce817c91f8da8fe56a66` (the version the Stretch revision's CMake file pins) | MIT, `signalsmith-linear/LICENSE.txt` |

Only the files the build includes are copied: `signalsmith-stretch.h`, and
`stft.h` and `fft.h` from Linear (the platform-specific FFT back ends are not
used). SHA-256:

```
1188667959ac19dd40c0a6abbce694e44705615ec4f0e8db8af0f1cfb4c5dea7  signalsmith-stretch/signalsmith-stretch.h
ee2ef82481ffb445ecdd4b3a4c1f82c0cddb2da8fe39d8e8dc384fffb3e7f06f  signalsmith-stretch/LICENSE.txt
20f3695bb8d162cf4b3f1aacdca477f0c8a301ffebd6fec53b437e9ce623462b  signalsmith-linear/stft.h
fb55f69ac14cdbac66b9c76053069ff63bc36d18af20d8c028b9acc0aad6516a  signalsmith-linear/fft.h
072b5e9eb5b22880bdf6256324654cf3ce53dba828edb911921121e1be09d9c3  signalsmith-linear/LICENSE.txt
```

Why vendored and not the npm package: `signalsmith-stretch` on npm (1.3.2)
only exposes a live AudioWorkletNode that re-seeks every render quantum and
holds one stream per node, so it cannot serve SandBox's shared offline mixer
(playback and export must produce the same samples). The owner approved
vendoring these sources and building a SandBox-specific WebAssembly module
with Zig 0.17.1 on 2026-12-05.

## Rebuilding and updating

1. `pip install ziglang==0.17.1` (a build tool only; not distributed).
2. `sh src/audio/stretch/build.sh` writes `src/audio/stretch/stretch.wasm` (about 85 KB; its only imports are three unused WASI stdio functions).
3. `npm test` (includes the pitch tests) and `node tests/bench/pitch.ts` (accuracy and cost).

To update upstream, copy the same files from new revisions, update the table
and hashes above, rebuild, and compare the bench results. Updating is a
dependency change and needs the owner's approval.
