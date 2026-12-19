# Devices and browsers

SandBox is one web app for every device: the same editor, the same project files, the same renders. Browsers are not all equally capable, though, and a phone is not a desktop. This chapter is honest about what has actually been tested, what should work but has not been checked on real hardware yet, and what does not work at all, so you can decide where to edit and what to expect.

## How SandBox decides what your browser can do

SandBox does not guess from your browser's name. When the editor opens, it **measures** what the browser can really do: which video and audio formats it can decode and encode, whether it can save straight to a file you choose, whether it can stream big renders to disk, and so on. You can see the results in **Help › Reference › This browser** and in **Settings › Preview & Performance** and **Import & Rendering**. If something the editor cannot work without is missing, it shows a page that says exactly what, and the Help pages still work.

That also means two browsers can both "run SandBox" and still differ. A common example: a browser that can play an MP4 with AAC sound may not be able to *write* AAC, so its MP4 renders carry Opus sound instead.

## Support at a glance

<<<<<<< Updated upstream
The table describes SandBox 0.3.1. "Not tested yet" means the browser's makers say it has what SandBox needs, but nobody has run SandBox on that combination for real, so treat it as experimental and keep backups.

| Browser and device | Status |
|---|---|
| Chrome and Edge on Windows | The main platform SandBox is developed and checked on: editing, VEGAS imports and renders. MP4 renders carry AAC sound. |
| Chrome on Linux | Checked in automated tests. There is no AAC encoder, so MP4 renders carry Opus sound. |
| Chrome and Edge on macOS | Not tested yet; expected to behave like Chrome and Edge elsewhere. |
| Safari 26 or later on Mac, iPad and iPhone | Not tested yet on real devices. Safari has the features the editor needs; renders are downloaded rather than saved to a chosen file. |
| Firefox 130 or later on a computer | Not tested yet. It has the features the editor needs; MP4 renders carry Opus sound and are downloaded. |
| Chrome on Android | Not tested yet; expected to behave like Chrome on a computer, with downloads instead of a save picker. |
| Firefox on Android | Cannot run the editor: it did not offer WebCodecs when this was written. The homepage and Help work. |
=======
The table describes SandBox 0.3.2. "Not tested yet" means nobody has run SandBox on that combination for real, which is not the same as "does not work": treat it as experimental and keep backups.

| Browser and device | Status |
|---|---|
| Chrome and Edge on Windows | **Recommended.** The main platform SandBox is developed and checked on: editing, VEGAS imports and renders. MP4 renders carry AAC sound. |
| Safari on an M1 iPad (iPadOS 27.2.1) | **Highly recommended** for what it was tested with: a real VEGAS project was opened there, its media replaced, edited and rendered. 0.3.2 makes the touch layout fit better (track headers, toolbars, the effect browsers, pitch without a keyboard); some layout details are still being improved. Other iPad models and iPadOS versions are not tested yet. |
| Safari on iPhone (iOS 27.2, iPhone 16 Pro) | **Not recommended for now** for full editing. The editor opens, but its controls are cramped on a phone screen. A layout made for phones is planned for a later version. |
| Firefox on a computer | The sliders that showed without a track in Firefox are fixed in 0.3.2 (checked in Firefox's own engine). Editing and renders on Firefox are otherwise not checked on real hardware yet. MP4 renders carry Opus sound and are downloaded. Firefox does not decode HEVC (H.265) video here (see [Media](media.md#if-a-file-will-not-decode)). |
| Chrome on Linux | Checked in automated tests. There is no AAC encoder, so MP4 renders carry Opus sound. |
| Chrome and Edge on macOS, Safari on a Mac | Not tested yet. |
| Opera (computer and phone) | Not tested yet. |
| Chrome on Android | Not tested yet; expected to behave like Chrome on a computer, with downloads instead of a save picker. |
| Firefox on Android | Not tested on a device. When last checked it did not offer the video decoding the editor needs, so the editor would show what is missing instead of starting. The homepage and Help work. |
>>>>>>> Stashed changes

If you try SandBox on a combination marked "not tested yet", a short report of what worked and what did not is genuinely useful (see [Troubleshooting](troubleshooting.md#reporting-a-problem)).

## Files, saving and downloads on different devices

How files come in and go out is the biggest practical difference between browsers:

- **Chrome and Edge on a computer** can open files with a picker that remembers them and can write straight into a file you chose. Save updates the same `.sbx`, renders go exactly where you picked, recent projects reopen, and media reconnects after a reload with a click.
- **Other browsers, and phones and tablets in general,** open files through the system's file chooser (on iPhone and iPad that is the Files app) and cannot write into an existing file. Save **downloads** a new `.sbx` each time, renders are **downloaded** when they finish, and after a reload the media has to be located again.

On iPhone and iPad, downloaded files usually land in the Downloads folder of the Files app. Keep your project's media in one folder there, so locating it again after a reload is a single step.

## Touch screens

The timeline has a full touch layer:

- **Tap** an event to select it, just like a click.
- **One finger** on empty rows, or on an event that is *not* selected, scrolls the timeline. On a *selected* event or its edges, it moves and trims as a mouse would. That way, swiping across a full timeline scrolls it instead of grabbing the first thing you touched.
- **Two fingers** pinch to zoom and move the view.
- **Double tap** acts like a double-click (it opens an event's effects, for example).
<<<<<<< Updated upstream
- **Long press** anywhere that has a right-click menu opens that menu. This is how you add media, effects and transitions on a touch screen: long-press an item in Project Media or an organizer and choose Add at Cursor or apply it to the selected events, since dragging between panes needs a mouse in most mobile browsers.

**Settings › Appearance › Control size** set to **Touch** (or Automatic, which chooses it when there is no mouse) makes buttons, fields and menus bigger. On narrow screens, the layout stacks the preview above the timeline, and the side pane and Master Bus open over the preview; tap outside them to close them.
=======
- **Long press** anywhere that has a right-click menu opens that menu. This is how you add media on a touch screen: long-press an item in Project Media and choose Add at Cursor, since dragging between panes needs a mouse in most mobile browsers.

Effects, transitions and generators need no dragging either: select the events, open the Video FX or Audio FX tab, tap an effect, **tap the preset you want**, then tap **Apply** (or the **+** on the effect's row). The preset you tapped is the one applied.

To change an audio event's own pitch without a keyboard, select it and tap **Pitch** in the timeline toolbar (also **Edit › Event Pitch…**). Steps of a cent, a semitone or an octave move each selected event from its own pitch; the field sets one value for all of them, with **±** for the sign, since not every on-screen number pad has a minus key.

**Settings › Appearance › Control size** set to **Touch** (or Automatic, which chooses it when there is no mouse) makes buttons, fields and menus bigger. Track rows grow with it, so a track's controls stay inside its own row, and on a tablet the toolbars wrap onto a second row instead of hiding buttons past the edge. On narrow screens, the layout stacks the preview above the timeline, and the side pane and Master Bus open over the preview; tap outside them to close them.
>>>>>>> Stashed changes

## Known limits on phones and tablets

Being upfront about these saves you some frustration:

<<<<<<< Updated upstream
=======
- **Phones** are not recommended for full editing yet: on a phone screen the workspace is cramped even with touch-sized controls. Opening, importing and saving work, but a layout designed for phones is still to come.
>>>>>>> Stashed changes
- The detailed editors (Pan/Crop, masks, the keyframe view, Track Motion and curves) work with one finger, but their handles are sized for a mouse and they have no pinch zoom. Typed values in those windows are the reliable way to get exact results on a small screen.
- **External Video Preview** opens a pop-up window, which is not designed for phones and tablets.
- Long or high-resolution renders need a lot of memory and free storage. A phone may stop a big render that a computer finishes easily; keep renders short there, or render on a computer.
- SandBox is not an installable offline app: it needs its site to load.

## Making backups across devices

Projects (`.sbx`) are small, so copying them between devices is easy, but the media they point to has to be copied too, and has to be located again on the other device. Settings, layouts and presets stay in the browser where you made them; use **Settings › Storage & Recovery › Back up to a file…** on one device and **Restore from a file…** on the other (see [Settings](settings.md#backing-up-and-restoring)). The web address matters as well: SandBox opened from a different address, even on the same device, keeps separate settings and autosaves.
