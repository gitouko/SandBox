# Roadmap

Recorded at the end of Prototype 0.1.3 (2026-12-05). These are directions, not commitments; nothing
here is implemented. Each item gets its own specification and owner approval before work starts,
and the standing rules still apply (local-first, no new dependencies without approval, GPL-3.0-or-later,
no executable content in project files).

## 0.1.4: compositing modes

- Blend modes per track (and possibly per event), applied in the compositor's premultiplied linear
  pipeline, with CPU reference math for each, like the effects.
- Decide the interaction with transitions (a transition mixes two pictures before or after the track's
  blend) and with track opacity.
- Groundwork in 0.1.3: tracks are composited in order into their own targets (`render/compositor.ts`),
  and transitions already work on whole track pictures.

## 0.2.0: VEGAS project (.veg) import

- Read-only import of the parts SandBox can represent: tracks, events, media references, trims,
  Pan/Crop, fades and crossfades with their curves, the Video FX SandBox has, pitch, generated media.
- Report everything that is not carried over, per event, instead of approximating silently.
- Needs a clean-room description of the format: no code from other projects without verified
  provenance and owner approval. Test fixtures must be the owner's own projects.
- Groundwork in 0.1.3: stable component ids separate from display names (`core/components.ts`), the
  Pan/Crop position in the chain, per-parameter animation channels, the six VEGAS curve types,
  per-edge transitions and fades.

## 0.2.x: more Video FX, transitions and generators

- Each new component is a definition in `core/components.ts` plus its parameter list, CPU reference,
  GPU shader, presets and a GPU-vs-reference check. Candidates: blur, sharpen, levels/curves, color
  correction, chroma key, mirror, mosaic, glow, distortion; more wipes; noise and pattern generators.
- Audio effects beyond Pitch Shift need a decision on the audio chain (a second processing stage was
  deliberately not added in 0.1.3).

## Later: scripting

- Automation of editing operations (batch edits, generated timelines), run explicitly by the user from
  the application, never from a project file. A `.sbx` file must stay data only.
- Needs a security model (what a script can reach), a sandbox and an API over the immutable project
  model and the history, so every script run is one undo step.

## Later: custom effects

- User-supplied effects (for example shader code) are executable content: they would live outside
  project files, be installed explicitly, and be referenced by id, with a defined fallback when a
  project uses an effect that is not installed.
- Needs validation, resource limits and a review of what a shader can do in WebGL before any work.
