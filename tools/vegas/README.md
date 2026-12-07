# VEGAS-side research tools

These files help answer compatibility questions that SandBox cannot answer from
`.veg` files alone. Nothing here is part of the SandBox application, its build or
its tests, and nothing here is needed to use SandBox.

## `SandBoxInventory.cs` (read-only inventory script)

**Status: not yet run inside VEGAS.** It has been compiled (C# 5, Mono `mcs`)
and exercised against stand-in classes outside VEGAS (`check/`), which proves
the JSON writer, the folder walk, the error handling and the privacy rule work.
It does not prove that VEGAS exposes every property under the names the script
asks for: a property VEGAS lacks is written as `null`.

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
| Legacy Deform `{F4205AB4…}` (687 uses in the corpus): which of its 14 stored numbers is which control | Deform at its default; then one project per control moved to one end of its range (VEGAS's Deform window lists the controls); one with two keyframes on one control |
| Legacy Linear Blur `{8DBE8301…}` (214 uses, identity inferred) | the plug-in's name as VEGAS shows it (from the inventory or the FX window); defaults; Angle moved; Amount moved |
| Custom compositor `{C8C5F00A…}` (THE EPICNESS OF FLIPPY, 4 tracks) | the inventory with **Yes** on that project: the compositor's name and parameters if VEGAS exposes them |
| OFX Bézier keyframes (interpolation numbers 7–10; none in the corpus) | one OFX effect (e.g. Gaussian Blur) with two keyframes set to each of VEGAS's Bézier-type curves, handles moved |
| Color Curves animation (no keyed Color Curves in the corpus) | Color Curves with two keyframes whose curves differ (one point moved; one point added) |
| Modern OFX Deform (no instance in the corpus) | the inventory with **Yes** on a project using it (parameter names), plus a saved sample at defaults and one per control |
| Pan/Crop mask parity | a mask (positive, negative, feathered In/Out/Both, Apply to FX on/off) rendered to stills by VEGAS next to the saved `.veg` |
