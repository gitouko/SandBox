# The timeline

The timeline is where the actual editing happens. Video tracks sit above audio tracks; each holds **events**, which are pieces of media (or generated media such as text) placed in time. An event does not change its media: it says "show this file from here to here, at this speed, with these effects". That is why you can cut, stretch and rearrange freely without ever damaging the original clip.

## Tracks

**Insert › Video Track** and **Insert › Audio Track** add tracks; you can also right-click a track's header (on its left) for **Insert Video Track** or **Insert Audio Track** next to it. Drag a header up or down to reorder, or use **Move Track Up/Down** from its menu. The header has the track's name (double-click it or press **F2** to rename the active track), its mute (**M**) and solo (**S**) buttons, and its level or volume and pan.

The track menu holds the rest:

- **Duplicate Track** makes an independent copy with all its events, effects, motion and envelopes (the media files are shared, not copied).
- **Switches** › Mute, Solo and, on audio tracks, **Invert Phase**.
- **Insert/Remove Envelope** adds volume, pan or mute envelopes on audio tracks and composite level or mute on video tracks (see [Audio](audio.md#track-envelopes)).
- **Track Display Color** tints the whole track and its events so you can find things in a busy project. It only changes how the timeline looks, never the output.
- **Track Group** puts tracks in organizational groups you can name and select together; groups never change the output either.
- **Set Default Track Properties…** makes this track's settings what new tracks of its kind start with.
- Video tracks also have **Track Motion…**, **Video Track FX…**, **Compositing Mode** and the compositing parent and child commands, which [Video effects](video-effects.md) explains. Audio tracks have **Audio Track FX…**, **Pan Type** and **Reset Pan to Center**.

## Selecting events

Click an event to select it. **Shift+click** selects every event from the first one you clicked to this one, **Ctrl+click** adds or removes a single event, and dragging on an empty part of the timeline draws a rectangle that selects everything inside it (hold Ctrl to add to the selection). **Ctrl+A** selects all events, and **Esc** clears the selection.

Without a keyboard, switch tools. The timeline toolbar starts with two: **Edit** and **Select** (also **Edit › Edit Tool** and **Edit › Selection Tool**).

- The **Edit Tool** is the timeline as it always worked: you move, trim and change events, and one finger on empty rows or on an unselected event scrolls.
- The **Selection Tool** only selects, so nothing gets moved or trimmed by accident. **Tap** an event to add it to the selection, and tap it again to take it out, like Ctrl+click. Tapping an edge, a fade handle or the FX button selects the event too. **Move your finger** across the timeline, starting anywhere, even on an event, and everything inside the box you draw is selected, like dragging on empty timeline with a mouse.

The Selection Tool has a few options next to it:

- **Range:** taps then mark a first and a last event, and everything between them is selected, on their tracks and the tracks in between, like Shift+click. The first event gets a dashed outline. Tap another last event to change the range, or **New start** to begin a new one. Tapping an empty place on a track ends the range there.
- **Add** (on by default) makes a box or a range add to what is already selected. Turn it off to replace the selection instead. Taps always add or remove.
- **All** selects every event and **Clear** selects none (the time selection stays).

With the Selection Tool, two fingers scroll and pinch to zoom, so you can select a few events, move to another part of the project and add more. The number on the Select button is how many events are selected, grouped ones included. While it is in use, the toolbar's own play buttons give their place to its options; the preview's transport still works.

When the selection is ready, tap **Edit**. The selection stays, and you edit it the usual way: drag one of the selected events to move them all, trim, split, delete, duplicate, group, change the pitch, or apply an effect. Esc also goes back to the Edit Tool. Selecting never changes the project and adds no undo steps, and a new project or a reload starts with the Edit Tool.

Events can be **grouped** (select them and press **G**; **U** ungroups). A video event and its own audio usually arrive grouped, so moving one moves the other and they stay in sync. When you need to move just one part, turn on **Options › Ignore Event Grouping** (Ctrl+Shift+U) for a moment; the groups are kept for later.

## Moving, trimming, splitting and slipping

- **Move:** drag an event's body. It can go to another track of the same kind.
- **Trim:** drag an event's left or right edge to show less or more of its media. **Edit › Trim Start** (Alt+[) and **Trim End** (Alt+]) trim the selected events to the cursor.
- **Split:** put the cursor where you want the cut and press **S** (Edit › Split). A split never changes what you see or hear: the two halves continue exactly where they were, even inside a fade or a crossfade.
- **Slip:** to change *which part* of the media an event shows without moving the event, change its **Source start** in **Event Properties** (Alt+Enter). That window also takes exact values for position, length, playback rate, opacity, gain, pitch, channels and fades.

**Cut**, **Copy** and **Paste** (Ctrl+X, Ctrl+C, Ctrl+V) paste at the cursor on the active track; **Duplicate** (Ctrl+D) copies the selection right after itself; **Paste Repeat…** (Ctrl+B) pastes the clipboard as many times as you say, either end to end or evenly spaced at an interval you choose, which is a huge time saver for YTPMV-style repetition. **Delete** removes the selection.

**Heal Split** (in the menu of selected events) joins the pieces of a cut back into one event, as long as they still fit together: same media, continuing where the other stops, with the same settings. If something was changed in between, it says what, and does nothing. **Close Gaps** moves the selected events together so nothing is left between them, **Select Events to End of Track** picks everything from an event on, and **Select All After Cursor** does that for the whole project.

## Event switches

**Switches** in an event's menu (and in Event Properties) turn things on and off for that one event:

| Switch | What it does |
|---|---|
| Mute | The event is not seen or heard, but keeps its place. It is drawn darker with slanted lines. |
| Lock | The event cannot be moved, trimmed, deleted or changed until you unlock it. A small padlock shows it. |
| Loop | The event repeats its media when it is longer than the file. |
| Invert Phase | Flips the polarity of an audio event. |
| Normalize | Raises (or lowers) an audio event so its loudest moment is just under full scale. The gain is on top of that, so you can still make it quieter. |
| Reduce Interlace Flicker | Softens a video event a little from line to line, for old interlaced footage and very thin lines that shimmer. |

Video events also have a **Resample mode** (follow the project, off, Smart, Frame blend or Force) and an **Undersample rate** in Event Properties, which shows only a share of the frames for that choppy look, without changing the speed: at 0.5 every second frame is shown, twice as long.

**Paste Event Attributes…** puts effects, Pan/Crop, fades, switches and other settings of a copied event on the selected ones, and you tick which ones you want. If a video event lost its sound, or the other way round, **Add Its Sound** (or **Add Its Picture**) brings the other half back in the right place, and **Synchronize** fixes a pair that slipped apart, either by moving the event or by moving what plays inside it.

## Snapping and quantizing

Snapping pulls edges and the cursor onto useful places so your cuts line up. **F8** turns snapping on and off; the **Options** menu chooses what it snaps to: the grid (Ctrl+F8), markers and region edges (Shift+F8), and events on every track (Ctrl+Shift+F8) rather than only the event's own track. Holding **Shift** while dragging inverts snapping for that one drag. When you drag with a finger, a button appears above the tracks that does the same for as long as you hold it with another finger. **Quantize to Frames** (Alt+F8) makes moves, trims and splits land on frame boundaries, which keeps video edits clean; **Free Audio-Only Edits** lets edits that touch only audio land on exact samples even then, which matters for tight YTPMV timing.

The grid spacing and the ruler format (time, frames, seconds, measures and beats, and more) are in **Options › Grid** and **Options › Ruler**, or **Grid Spacing and Ruler…**. They are project settings, saved with the project. With a tempo set in Project Properties, the grid can follow beats, which makes cutting to music much easier.

## Fades, crossfades and transitions

When two events on one track overlap, they **crossfade**. Whether new overlaps crossfade automatically is **Options › Automatic Crossfades**, and **Remove Crossfade (cut)** in the event's menu turns one back into a hard cut. On audio events you can drag the small handles in the **top corners** to make a fade in or out, and the fade's shape (Linear, Fast, Slow, Smooth, Sharp) is in Event Properties. Video events get fades from their menu (**Add Fade In**, **Add Fade Out**), and any fade or crossfade can become a transition: pick one under **Transition Type** in the menu, double-click it for **Transition Properties**, or drop a transition from the Transitions tab onto a cut. More in [Video effects](video-effects.md#transitions).

Each event also has a **level line** near its top: drag it down to lower a video event's opacity or an audio event's gain, and double-click it to reset it.

## Speed, reverse and velocity

Right-click a selection for **Reverse** and **Normal Speed**; Event Properties sets an exact playback rate. To stretch an event to a length by dragging, hold **Ctrl** while dragging its edge, or turn on the **Time Stretch/Compress** tool in the bottom toolbar so edges always stretch. Audio keeps its pitch while stretched if **Preserve Pitch** is on for it, and you can choose *how* it is stretched (see [Audio](audio.md#stretching-and-pitching-a-sound)). Reversing twice, or going back to normal speed, brings the event back exactly as it was, because the place in the media at the event's start never moves.

Video events can also have a **velocity envelope** (from the event's menu), a line on the event that changes how fast its media runs over time, from backward through frozen to triple speed. Right-click its points for exact values and curves; **View › Event Velocity Envelopes** shows or hides the lines.

## Takes

An event can hold several **takes**: alternative media for the same spot, handy for trying different clips in one place. **Add Take** in the event's menu adds one, **Alt+T** and **Alt+Shift+T** cycle through them, and **Rename Take…** and **Delete Playing Take** do what they say. Projects imported from VEGAS keep their takes.

## Markers, regions and the time selection

Press **M** to drop a marker at the cursor (it works during playback too, great for tapping along to a beat), and **Ctrl+Left/Right** jumps between markers. Dragging in the ruler makes a **time selection**; drag its edges to resize it, Shift+click extends it (or hold a finger on the ruler and choose **Extend Time Selection to Here**), and double-clicking the bar above the ruler selects the whole project. **R** turns the time selection (or the selected events' span) into a **region**: a named, saved stretch of time. Right-click a region for Select, Loop, **Render Region…**, Rename and Delete. **Q** loops playback of the time selection. The time selection itself is not an edit, so it never adds undo steps.

## Auto Ripple

With **Auto Ripple** on (Ctrl+L, or the toolbar), deleting, cutting, pasting, inserting, trimming and moving shifts whatever comes after, so you do not leave gaps behind. **Options › Auto Ripple Mode** chooses what moves along: **Affected Tracks**, **Affected Tracks, Markers**, or **All Tracks, Markers**.

## Undo, Live Preview and touch

Every action is one undo step (**Ctrl+Z**, **Ctrl+Y**), and the Edit menu says what the next undo will undo. Windows that change something, like Event Properties or a transition, show their changes live in the preview and timeline before you apply them; Cancel throws them away. That is **Live Preview**, and you can turn it off in Options if you prefer.

On a touch screen, a tap selects an event, one finger on empty rows or on an unselected event scrolls the timeline, and on a selected event or its edges it edits as a mouse would. Two fingers pinch to zoom, a double tap acts like a double-click, and a long press opens the same menu a right-click does. To select several events, switch to the **Selection Tool** (above). [Devices and browsers](devices.md#touch-screens) has the details. Zoom with **=** and **-** (when no audio is selected), Ctrl+wheel or pinch; the `\` key fits the whole project in view.
