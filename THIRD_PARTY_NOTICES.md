# Third-party notices

## Distributed with SandBox

### Mediabunny 1.66.5

- Source: <https://github.com/Vanilagy/mediabunny> (npm package `mediabunny`, version 1.66.5, unmodified)
- License: Mozilla Public License 2.0 (<https://mozilla.org/MPL/2.0/>)
- Use: reading media containers and decoding and encoding through WebCodecs.

The built site includes Mediabunny's code unmodified. Its source is at the link above. MPL-2.0 allows combining it with GPL-3.0-or-later code in a larger work (MPL-2.0 §3.3).

The build tools (TypeScript, Vite and their dependencies) are used only to build SandBox and are not distributed with it.

## Engineering references (no code included)

### BananaV

- <https://github.com/acasoq-web/BananaV>, studied at revision `b90f41337eba58b8db03ee62f15e49c3faadf15e` (version 0.4.0)
- License: GPL-3.0-or-later

SandBox's time representation, Pan/Crop model and effect formulas were informed by BananaV's design and by its documentation of how VEGAS Pro's effects behave. SandBox is an independent TypeScript implementation and contains no BananaV source code. [docs/architecture.md](docs/architecture.md) describes where SandBox deliberately differs.

VEGAS Pro is a trademark of its owner. SandBox is not affiliated with it and does not claim compatibility with its projects or exact equivalence with its output.
