# Media

Everything you edit starts as media: video clips, sounds and pictures from your computer. SandBox reads them where they are and never copies or uploads them, so importing a huge file is instant and your disk does not fill up with duplicates. The flip side is that the project only knows *where* the files were, which is why this chapter also covers what to do when they move.

## Importing media

Press **Ctrl+I** (File › Import Media…), use the **Import Media…** button at the top of the Project Media tab, or simply drag files from your file manager onto Project Media or straight onto the timeline. SandBox offers these file types:

- **Video:** `.mp4`, `.m4v`, `.mov`, `.webm`, `.mkv`
- **Audio:** `.mp3`, `.wav`, `.m4a`, `.aac`, `.ogg`, `.opus`, `.flac`
- **Pictures:** `.png`, `.jpg` and `.jpeg`, `.webp`

Being able to *pick* a file is not the same as being able to *decode* it, though. What actually plays depends on the codecs your browser has: H.264 with AAC in an MP4 works almost everywhere, while H.265 (HEVC), AV1 or some audio codecs depend on the browser and the computer. If a file cannot be decoded, SandBox says so and leaves the project as it was. **Help › Reference › This browser** shows which codecs your browser decodes, so you know before you build a whole project around a clip.

### If a file will not decode

When the browser cannot decode a file's picture or sound, SandBox says which codec it is (for HEVC, also its profile, such as Main or Main 10) and what it could still use. A file whose sound decodes but whose picture does not comes in as **sound only**, and the message says so; nothing pretends the whole file came in. Replace Media and locating a VEGAS project's media check the file first: a file without a picture this browser can decode is refused for video events, and your project and its media stay as they were.

HEVC (H.265) is the usual case. Whether a browser decodes it depends on the browser, the computer's graphics hardware and the profile: Safari on Apple devices usually does, Chrome and Edge do on many computers with hardware support, and Firefox did not when 0.3.2 was tested. If a clip will not decode, convert it on your own computer (for example with HandBrake or ffmpeg) to **H.264 video with AAC sound in an MP4 file** and import or replace with that. Converting re-encodes the picture, so keep the original and use a high quality setting; for a VEGAS project, keep the converted file the same length and frame rate as the original so events still line up.

## Project Media: entries, groups and views

Each imported file becomes a **media entry** in Project Media. An entry is more than a file name: it can have its own **Media FX** (effects applied everywhere the entry is used), its own looping, and its own name. Usually one entry reads one file, but several entries can read the *same* file, for example after a VEGAS import or after you replaced a few entries with one clip. They share the decoded file in memory but keep their own settings.

The **Grouped** and **Individual** buttons at the top of the pane switch between two views. Grouped shows entries that read one file together under that file, which makes "replace everything that uses this clip" easy. Individual lists every entry on its own. Right-click (or long-press on a touch screen) an entry for its menu:

| Command | What it does |
|---|---|
| Add at Cursor (Enter) | Puts the entry on the timeline at the cursor, on the active track. |
| Replace Media… | Swaps the file this entry reads for another one (below). |
| Locate File… | Points the entry at its file again after it moved. |
| Media FX… | Effects on this entry wherever it is used, before each event's own effects and Pan/Crop. |
| Media Properties… | Facts about the entry and the file, its looping, and where its sound starts. |
| Loop Media | Makes the media repeat when an event is longer than the file. |
| Remove from Project | Only for entries no event uses; the file on disk is never touched. |

A group has the same commands for all its entries at once (**Replace All N Entries…**, **Replace N Selected Entries…**, **Replace One Entry**, **Locate File…**, loop all, and **Media Properties › Shared File and All Entries…**), plus a way to copy one entry's Media FX to the others.

## Media Properties and "Sound starts at sample"

Media Properties shows what the file contains (picture size, sample rate, length), how many events use the entry, its Media FX and looping. For files with sound there is one setting worth knowing about: **Sound starts at sample**. AAC audio encoders put a little silence at the start of every file, and players are supposed to skip it. Many files say how long it is, but some do not, and VEGAS then skips 2112 samples by its own rule. SandBox follows the same rule for media you locate for an imported VEGAS project, so the sound lines up with the picture the way it did in VEGAS. You rarely need to change it, but it is the fix for one specific case explained in [VEGAS projects](vegas-projects.md#rendering-a-project-into-itself-teox-and-powers).

## Replace Media

Replace Media is one of the most useful tools for YTP and YTPMV work: you keep every cut, effect and keyframe of an edit and just change *what* it is made of. Choose **Replace Media…** for one entry, a selection, or all entries of a group, and pick the new file. Before anything changes, the window shows the old and new media, how many events use them, and notes about what is different. The events keep their timing, their places in the source, rates, Pan/Crop, effects, pitch, gain and crossfades. Undo puts the old media back.

A few situations get extra care:

- **A different picture size with the same shape** keeps the Pan/Crop framing as it was.
- **A different shape** (say 4:3 instead of 16:9) is framed the way VEGAS frames it: events that maintain the aspect ratio show the new picture fitted inside the old area, the others take the new shape.
- **A shorter file** can only replace the old one by looping, because the events read further into the source than the new file goes. The window says so and offers **Loop** before it lets you replace.
- **A file without a picture** (or without sound) cannot replace media whose events need one, and the window tells you which.

## When media is missing

Because projects point to files, moving or renaming a clip disconnects it. When a project opens with media that is not connected, a notice says how many files are missing and offers **Reconnect** and **Locate…**. In Chrome and Edge on a computer, SandBox remembers the files you picked, so after a reload **Reconnect** usually brings everything back with one click (the browser may ask you to confirm access). In other browsers files cannot be remembered between visits, so you point to them again each time you open the project.

Pointing an entry at a **different video** than the one the project was made with is fine too, whether you do it with **Locate File…** or from the missing media list. SandBox compares the file with what the project remembers, and if it is not the same one it does not refuse and does not swap it silently: a window called **This Is a Different File** shows both, says what is different (length, picture size, sound) and lets you choose **Use This File Instead** or go back and leave everything as it is. If the new file is shorter than what the events need, looping is offered, as with Replace Media. Everything that read the old file is changed together, and Undo puts it back.

**File › Locate Missing Media…** lists every missing file with how many events use it. Locate each one, or use **Search a Folder…** (where the browser supports it) to point SandBox at a folder and let it find every missing file inside by name. While media is missing the preview leaves it out, and a render refuses to start until it is found, so you never get a file with holes in it by accident.

## Looping

**Loop Media** repeats the file when an event runs past its end, which is great for backgrounds, beat loops and stretched moments. Events keep their own places in the source; the media is simply read "wrapped round" inside the file, and keyframed animation keeps running instead of restarting at each repeat. The switch on the media is for every event that uses it; one event can also loop or not by itself, with **Switches › Loop** in its menu.

Subclips are the exception: the switch on the media does nothing for them. An event made from a subclip only ever plays the subclip (see below), and where the file is shorter than that it shows black and plays silence, exactly as VEGAS does.

## Subclips

A **subclip** is a named piece of a file that you can use again and again: one word out of an interview, one kick out of a drum loop. It shows in Project Media under its file, and it does not make a new file, it only remembers where the piece starts and ends.

- **Make one** from an event with **Subclip and Media › Create Subclip…** in its menu (it takes the part of the file the event shows), or from a file in Project Media with **New Subclip…**. The window has the picture, a slider to look through the file, **Set Start** and **Set End**, exact times, a name, and **Reversed** if it should play backward.
- **Use it** like any media: drag it onto the timeline, or choose **Add at Cursor** from its menu.
- **Change it** with **Name and Range…**. Events you already made from it keep what they show; the new range is for the ones you add afterwards.
- **Remove it** with **Remove Subclip**. Events made from it stay, they just are not tied to a subclip anymore.

A subclip is as long as it is: you can drag the edges of its event in and back out again, but not past the start or the end of the subclip into the rest of the file. If you want it longer, turn on **Switches › Loop** for the event and it repeats the subclip.

Subclips in a VEGAS project come across with their names and the length they had there, used or not, reversed ones too. An event that VEGAS was repeating a subclip in (because it was longer than the subclip) gets Loop turned on, so it keeps repeating. If you imported a project before SandBox knew all this, **Re-evaluate Native Compatibility** adds it from the original `.veg`.

## Images

Pictures work like video events with a single frame. You can stretch them to any length, put them through Pan/Crop and effects, and they keep their transparency, which makes PNG logos and cut-outs easy to composite over video (see [Video effects](video-effects.md#compositing-and-parent-tracks)).
