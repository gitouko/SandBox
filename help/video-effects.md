# Video effects, Pan/Crop and compositing

This is where a plain cut turns into an actual edit: effects, zooms, masks, picture-in-picture, layering and transitions. SandBox has 74 Video FX, 25 transitions, 8 media generators, 15 compositing modes and 3 custom compositors, and almost every setting can be keyframed. The full list with a line about each one is in the [Reference](reference:components); this chapter explains how the pieces fit together, because *where* an effect sits changes what it does.

## Where effects can go

An effect can be applied at four levels, and they are processed in this order:

1. **Media FX** belong to a media entry and apply wherever that entry is used, before anything else. Good for fixing a clip once (color, crop, levels) instead of on every event. Right-click the entry › **Media FX…**.
2. **Event FX** belong to one event. This is where most effects go. Double-click a video event, or right-click it › **Event FX…**, or **View › Event FX and Pan/Crop**.
3. **Video Track FX** process everything a track shows, before its level and compositing mode. Moved past **Composite** in the track's chain, they process the picture of that track *and everything below it*. Right-click the track › **Video Track FX…**.
4. **Video Output FX** process the finished frame of the whole project, after every track is composited. **View › Video Output FX**, or the FX button above the preview.

## Adding an effect

Open the **Video FX** tab in the side pane. You can search by name, description or category, filter by category (Stylize, Color, Composite, Sharpen, Light, Distort, Blur, Generate) and star favorites. Pick an effect and its presets appear with little previews, drawn by the real renderer, so what a tile shows is what the preset does. Click or tap a preset to choose it (until you do, the first one is chosen); the row under the presets names it. Then either:

- **Drag** the effect or a preset onto an event on the timeline, or
- select one or more events and choose **Apply**, the **+** on the effect's row, double-click the effect or press Enter: each applies the chosen preset. Double-clicking a preset applies that one.

With several events selected, each one gets its own copy of the effect, so you can tweak them separately afterwards. On a touch screen, tap the preset and then Apply.

The descriptions under the list take room in a small pane. To hide them, open the menu button beside the search box and turn off **Show Descriptions** (also in **Settings › Workspace**); Apply and the chosen preset stay, and search still looks through the descriptions. The same switch applies to Audio FX, Transitions, Media Generators and Compositors.

## The Event FX window

The Event FX window shows the event's whole chain in a bar along the top, in processing order, with **Pan/Crop** as one of the items. That detail matters: effects to the *left* of Pan/Crop work on the original, upright source picture, and effects to the *right* work on the frame after it has been placed, zoomed and rotated. A blur before Pan/Crop zooms in with the picture; a blur after it stays the same size on screen. Drag items in the bar to reorder them, or focus one and press **Alt+Left/Right**. Each item has a bypass switch, and every reorder or change is one undo step.

Each effect has its controls, all with typed fields, and a **preset bar**: factory presets, plus your own that you can save, rename, overwrite (it asks first) and delete. User presets are kept in this browser and can be exported and imported from the organizer's menu, so you can share them or move them to another computer.

## Keyframes

Every setting can be animated, not only numbers: colors, positions, curves, switches, choices, look-up tables, gradients, and the text of a title. The keyframe view at the bottom of the window shows one row per parameter; set a value at the cursor and a key is written there, only for the parameter you changed. What cannot sit halfway, such as a switch, a choice or a text, holds until its next key and then changes at once. A few settings move others along (a crop moves its Location to keep the anchor in place, White Balance's neutral color sets its temperature and tint), so they get keyframes together. The handful of settings without a check box in the keyframe view are the ones that do not change the picture at all, and their help says so. **Ins** adds and **Del** removes keyframes, **Page Up/Page Down** jumps between them and **Up/Down** moves between rows. Between two keys the value follows one of six curves: **Linear**, **Fast**, **Slow**, **Smooth**, **Sharp** or **Hold**. Keys are anchored to the media's content, so splitting, trimming or moving an event never moves its animation off the picture it belongs to.

On a touch screen the keyframe view has a **Select** button: with it on, tapping keyframes adds them to the selection or takes them out, and dragging draws a box around several, on every row it crosses. Dragging one of the selected keys moves them all. Two fingers zoom and scroll in time.

## Pan/Crop

Pan/Crop decides which part of the source fills the frame: zoom, move, rotate and flip. The Pan/Crop window has a large workspace with its own zoom, a box with eight handles and a rotation handle, typed properties for exact values, **Lock box aspect** (Shift inverts it while dragging) and the current source frame behind it. Each change at the cursor becomes a keyframe on the Position lane. You can also do quick edits right on the **Video Preview**: the selected video event under the cursor shows its box there, and dragging it edits the same Pan/Crop.

## Masks

Switch the Pan/Crop window to **Mask** mode to cut shapes out of the picture. Draw with the **pen** (click for corners, drag for curves, close the path to make it cut), or start from a **rectangle** or **ellipse**. Anchors can be dragged, added and removed, and their tangents made smooth, corner or split. Without a keyboard, **Add points**, **Split**, **Even** and **Centered** beside the tools do what Shift, Alt and Ctrl do with a mouse. A mask can be positive or negative, have its own opacity, feather inwards, outwards or both, and be moved, scaled and rotated as a whole; one event can hold several paths. Masks have their own keyframe lane, so they can follow something moving. **Apply to FX** limits the event's effects to the masked area instead of cutting the picture, which is how you blur a face or recolor one object.

## Color Corrector (Secondary)

**Color Corrector (Secondary)** corrects only the colors it picks. Its window is laid out like VEGAS's:

- **The limits** decide what is picked: **Limit luminance** (0 to 255), **Limit saturation** (0 to 162, the saturation of pure red) and **Limit hue** (a center and a width, in degrees around the vectorscope). Each limit's check box switches it on, and its **Smooth** fades the pick out beyond its range. **Show mask** shows what is picked in white; **Invert mask** corrects everything else instead.
- **The corrections** apply to what is picked: the **Chrominance** wheel adds a color (drag anywhere on the wheel; 0° is to the right and 90° up, so red is near 103°; the farther from the middle, the more of it), then **Rotate hue**, **Saturation**, **Gamma**, **Gain**, **Offset** (in 8-bit steps) and **Alpha**. Double-click the wheel to reset it; with the wheel focused, Left and Right turn the angle and Up and Down change the magnitude (Shift moves ten times as far). Angle and Magnitude also have typed fields, like every other value.
- **Picking on the Video Preview.** Press **Select effect range**, then click a color on the preview or drag a rectangle across several: the limits are set to what those colors span (the hue limit stays as it was if only grays were picked). The eyedropper at the **right** under the wheel sets the wheel to the hue of the color you click; the one at the **left**, with the minus, sets it to the opposite hue, which takes that color away (useful for a color cast). Picks read the picture as it enters this effect at the cursor: effects before it count, effects after it do not, and in Video Output FX it is the finished frame with the Output FX before it. Esc, or the same button again, gives up a pick. Picking works with a finger too.
- **Presets:** VEGAS's six (Invert Color, Desaturate All but Reds, Desaturate Highs, Boost Mids, Darken Mids, Saturate Greens), plus your own.

Projects that used SandBox's earlier Color Corrector (Secondary) still look as they did; its window offers **Use the current version**, and Re-evaluate Native Compatibility updates the ones imported from VEGAS that were not edited since. VEGAS projects import into the current one with all their settings.

## Picture in Picture, Track Motion and Parent Motion

The **Picture in Picture** effect puts an event in a box anywhere on screen; while its window is open, its handles replace the Pan/Crop box on the preview. For moving a whole track, use **Track Motion…** from the track menu: a workspace with the project frame and a box you move, resize and rotate (with a movable rotation center), typed values, and three lanes for **Position**, **2D Shadow** and **2D Glow**. On a compositing parent, **Parent Motion…** moves the whole group at once.

## Compositing and parent tracks

Tracks are stacked: what a track shows is laid over the tracks below it. **Compositing Mode** in the track menu decides how: Source Alpha (normal, using transparency), Cut, Multiply (Mask), Darken, Burn, Add, Screen, Lighten, Dodge, Overlay, Hard Light, Soft Light, Difference, Subtract and Difference Squared. **Make Compositing Parent** turns a track into the parent of the tracks indented below it, so they are composited together first and the group is then blended as one, with its own **Parent Composite Mode** and Parent Motion. That is the key to masks made from other tracks and to layered effects.

The **Compositors** tab adds three custom compositors: **Displacement Map**, **Height Map** and **Bump Map**. Drag one onto a video track (or double-click it with a track active) and the track's picture *guides* what is below it instead of being drawn over it, for example warping the lower tracks by the brightness of this one. **Custom Compositor Settings…** in the track menu edits it.

## Generated media

The **Media Generators** tab and the **Insert** menu make media out of nothing: **Titles & Text**, **Solid Color**, **Color Gradient**, **Checkerboard**, **Shapes**, **Test Pattern**, **Noise Texture** and **Credit Roll**. Press **T** to put text at the cursor. Generated media is treated like any other source: Pan/Crop, effects, masks, transitions and opacity all work on it, and its own settings (font, colors, gradient points, scroll speed and so on) are in the Event FX window and can be keyframed.

## Transitions

Every fade and crossfade can be a transition. There are 25 of them in six groups (fades, wipes, moves, shapes, 3D and page effects), from a plain **Dissolve** to **Page Peel** and **3D Cascade**. Drag one from the **Transitions** tab onto a cut or an existing fade, or right-click a fade › **Transition Type**. Double-click a transition (or **Transition Properties…** in the event's menu) to open its window: type, progress curve, parameters and duration, with a **Position** slider that moves through the transition so you can check any moment of it. Changes are previewed live; **Apply** keeps the window open, **OK** applies and closes, **Cancel** throws the changes away.

## A worked example: a zoom punch

To make a quick zoom "punch" on a beat: split the event at the beat (**S**), double-click the right half, and in Pan/Crop make the box smaller (that zooms in). Move the cursor a few frames later, make the box full size again, and set the first key's curve to **Fast**. Add a **Radial Blur** after Pan/Crop and keyframe its amount from high to zero over the same frames, and you have the classic punch-in. Save the effect as a preset and drag it onto every beat you want.
