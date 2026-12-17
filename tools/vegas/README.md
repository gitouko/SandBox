# VEGAS-side research tools

These files help answer compatibility questions that SandBox cannot answer from
`.veg` files alone. Nothing here is part of the SandBox application, its build or
its tests, and nothing here is needed to use SandBox.

## `SandBoxInventory.cs` (read-only inventory script)

**Status:** version 1 ran in the owner's VEGAS Pro 18 (December 2026) and
settled several questions (the Custom compositor of THE EPICNESS OF FLIPPY's
four tracks is reported as Difference; Newsprint and Border are OFX conversions
of legacy classes; parameter names, types and choice lists of the OFX effects
in that project). **Version 2 (SandBox 0.2.4), not yet run inside VEGAS**,
adds what version 1's output showed missing: compositor lists under more
property names, plus the Vegas object's property names when none is found;
every occurrence's place (track, event and chain index, up to 64 per plug-in,
with bypass and preset); vector and color values as numbers instead of type
names; each OFX parameter's keyframe count; and the bus tracks (the Master
Bus's volume, mute and effects, where the API exposes them). It is compiled (C#
5, Mono `mcs`) and exercised against stand-in classes (`check/`); a property
VEGAS lacks is written as `null`.

What it lists:

- every plug-in under VEGAS's Video FX, Audio FX, Transitions, Generators and
  compositor lists: name, `UniqueID`, `ClassID` (null where VEGAS refuses it,
  as it does for OFX plug-ins), the OFX flag VEGAS reports, the folders it
  appears in and its preset names;
- if you answer **Yes** to the first question, the effects used in the open
  project, grouped by plug-in: how many, where (event, track, output), preset
  names, how many have keyframes, and for OFX plug-ins the parameter names,
  labels, types, choice names and current values of one instance. VEGAS's
  scripting interface does not expose the parameters of older non-OFX
  plug-ins, so for those only the counts and presets appear. Each track's
  compositing mode and custom compositor (if VEGAS exposes it) are listed too.

What it never does: change the project, a plug-in, the registry or VEGAS's
preferences (it only reads properties and walks lists); make a network request;
collect account data; write anything except the one JSON file you choose. Of
the project it records the file name only, not the folder.

How to run it:

1. In VEGAS Pro 14 or later, open the project you want listed (or none), then
   **Tools › Scripting › Run Script…** and choose `SandBoxInventory.cs`.
   (VEGAS Pro 13 or earlier: first change `using ScriptPortal.Vegas;` to
   `using Sony.Vegas;` near the top of the file.)
2. Answer the question (Yes: include the open project's effects; No: plug-ins
   only; Cancel: stop).
3. Choose where to save `sandbox-vegas-inventory.json`.
4. Close the project without saving if VEGAS asks (the script changes nothing,
   so there is nothing to save).

The file is yours: share it with SandBox's development only if you want to.
Plug-in names of third-party products in it are facts about your installation;
SandBox uses them as names only.

Checking the script outside VEGAS (optional, needs Mono or the .NET SDK; not a
SandBox dependency):

```
cd tools/vegas/check
mcs -langversion:5 -r:System.Windows.Forms.dll -out:inventory-check.exe ../SandBoxInventory.cs Stand-ins.cs Run.cs
mono inventory-check.exe > inventory-check.json
```

## Controlled samples that would settle open questions

The questions below need small projects saved by VEGAS itself, each changing
one thing, because the stored bytes of older (non-OFX) plug-ins have no names.
Use a short generated event (Solid Color is enough) so no media has to travel
with the project. Save each as its own `.veg` and keep the VEGAS version.

| Question | Samples |
| --- | --- |
| Legacy Deform `{F4205AB4…}` | **Layout settled in 0.2.5** by the owner's `Deform Research` project. Still open, each as one event on a picture with detail (not a plain color), with VEGAS's render, PNG if possible: a Squeeze of 0.5 with Amount −1 and −0.5; the same Squeeze with an opaque **blue** background, then red at half alpha; a Squeeze with a Shear and a Curve together; Squeeze Top with Center image off, Curve Left with it on; one control at two keyframes with different values (not Amount alone) |
| Newsprint `{F32240A5…}` (its dot size and type 0 are read since 0.2.5, inferred) | Each Type (Color, Monochrome, Offset color) saved as the legacy class if an older VEGAS is at hand; the Newspaper preset rendered on a photograph (PNG) |
| Master Bus (faders read since 0.2.5 from New MAD VEG 3 Remake, −2 dB both) | One project with left and right unlinked (−3/−9 dB), one with the master muted, one with VEGAS Reverb on the Master Bus FX, one with Reverb bypassed, one with a master volume envelope |
| Test Pattern `{C55DDAF9…}` (pattern number 5 = Gradient in the corpus) | one project per VEGAS Test Pattern preset (SMPTE Bars NTSC/PAL, Color Bars NTSC/PAL, White/Yellow Porches, Pluge and Porches, Ramp, Gradient), each unchanged, plus a frame-0 PNG of each |
| Legacy Linear Blur `{8DBE8301…}` (214 uses, identity inferred) | the plug-in's name as VEGAS shows it (from the inventory or the FX window); defaults; Angle moved; Amount moved |
| Custom compositor `{C8C5F00A…}` (THE EPICNESS OF FLIPPY, 4 tracks) | Answered in 0.2.4: VEGAS Pro 18 reports those tracks as Difference. Still open: the legacy Displacement Map `{A0EA25A6…}` and Height Map `{784AC605…}` compositors' settings — a track with Custom compositing by each at defaults, then each control moved alone |
| OFX Bézier keyframes (interpolation numbers 7–10; none in the corpus) | one OFX effect (e.g. Gaussian Blur) with two keyframes set to each of VEGAS's Bézier-type curves, handles moved |
| Color Curves animation (no keyed Color Curves in the corpus) | Color Curves with two keyframes whose curves differ (one point moved; one point added) |
| Modern OFX Deform (no instance in the corpus) | the inventory with **Yes** on a project using it (parameter names), plus a saved sample at defaults and one per control |
| Pan/Crop mask parity | a mask (positive, negative, feathered In/Out/Both, Apply to FX on/off) rendered to stills by VEGAS next to the saved `.veg` |
| The other legacy effects read since 0.2.5 (inferred) | VEGAS's PNG of one frame of THE EPICNESS OF FLIPPY (or X Goes Crazy) for an event with each of: Newsprint, Swirl, Light Rays, Soft Contrast, Gradient Map, Threshold, Wave, TV Simulator, with only that effect left on the event, and a PNG of the same frame without it |
| OFX Crop, Levels, Brightness and Contrast, Color Corrector, Chroma Keyer, Channel Blend, Black and White, Chroma Blur, Sharpen, Radial Blur (parameter names unknown) | the inventory with **Yes** on one project that has each of them once |
| Pitch Shift, Preserve duration | a WAV of a few of Flippy's pitched drum events from VEGAS, and the same events unpitched |
| Project tempo | two projects that differ only in the tempo of Project Properties (120 and 150) |
| Regions, event envelopes | one project with a named region; one with an event velocity envelope of three points |
| 0.2.4 effect parity (none compared with VEGAS yet) | next to each saved `.veg`, VEGAS's render: Reverb, Chorus, ExpressFX Delay and Flange/Wah-Wah on a short click or tone (WAV, a few seconds, at defaults and one preset each); Swirl, Glow, Unsharp Mask, Lens Flare, Cookie Cutter, Radial Pixelate and Film Effects on one still picture (PNG of frame 0); a Displacement Map, Height Map and Bump Map Custom compositor over a still at defaults |
