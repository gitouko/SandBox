# Getting started

SandBox is a free, open-source video editor that runs right in your browser, made for YouTube Poops, YTPMVs, logo edits and pretty much any other kind of creative editing. If you have used VEGAS Pro before, a lot of it will feel familiar on purpose: you work with tracks and events, Pan/Crop, effect chains, compositing and keyframes, and SandBox can even open your old `.veg` projects. There is nothing to install and no account to make, so you can open the editor and start straight away.

The most important thing to know before anything else is that SandBox is **local-first**. Your videos, sounds and pictures are read from your own computer, and rendering happens on your own computer too. Nothing gets uploaded anywhere, there is no tracking, and the only things SandBox ever downloads are its own files from the site you opened it on. That is great for privacy and it means a 2 GB clip never has to travel over the internet, but it also means your files are your responsibility: SandBox points to them, it does not keep copies.

## Public alpha: what that means for you

SandBox is in **public alpha**. Most of the editor works well and has been tested hard on real projects, but it is still changing, and some browsers and devices have not been tested properly yet (see [Devices and browsers](devices.md)). In practice that means three habits will save you from most headaches:

- Save your project to a `.sbx` file regularly (Ctrl+S), instead of relying on autosave alone.
- Keep your original media files where they are, and keep backups of anything you cannot replace.
- If something breaks, tell us through **Help › Report a Bug or Send Feedback** (more in [Troubleshooting](troubleshooting.md#reporting-a-problem)).

## What your browser needs

The editor needs a reasonably current browser with a few specific abilities: WebCodecs (to decode and encode video and audio), WebGL 2 (to draw the picture on the graphics card), AudioWorklet (for playback) and OffscreenCanvas (for rendering and snapshots). It also has to be opened from a secure address, which means `https://` on the real site or `http://localhost` when you run SandBox yourself. Opening the files straight from a folder (a `file://` address) does not work.

If something is missing, the editor tells you exactly what instead of half-working, and the Help pages keep working in any browser. Current Chrome and Edge on a computer have everything. Other browsers may have it too, but formats differ, so check **Help › Reference › This browser** inside the editor: it measures what your browser can actually read and write rather than guessing from its name. You can also see the generated lists in the [Reference](reference:browser).

## The Welcome window

When SandBox starts, the Welcome window opens first. It is basically a starting point for everything:

- **Open VEGAS Project (.veg)** imports a VEGAS Pro project as a new SandBox project (the `.veg` file itself is only read, never changed).
- **Open SandBox Project (.sbx)** opens a project you saved before.
- **New Project** starts an empty project with your new-project settings.
- **Recent projects** lists projects you opened or saved, in browsers that can reopen files.
- **Continue where you left off** appears only when there is unsaved work SandBox kept for you, for example after a crash, a closed tab or a reload. **Restore** opens it, **Discard** throws that copy away (it asks first if the work was never saved to a file).
- **Settings & Configurations** and **Help & Introduction** open those windows.

The window also lists anything this browser limits, such as a format it cannot write. If you would rather not see Welcome every time, untick **Show this window when SandBox starts**; you can always bring it back from **Help › Welcome**. Cancelling a file picker from Welcome changes nothing, so it is safe to poke around.

## Finding your way around the workspace

The workspace is split into a few areas, and each one has a clear job:

| Area | What it is for |
|---|---|
| Menus and toolbar (top) | File, Edit, Insert, View, Options and Help, plus quick buttons for new, open, save, import, undo, split and more. |
| Side pane (left) | Tabs for **Project Media**, **Video FX**, **Audio FX**, **Transitions**, **Media Generators** and **Compositors**. |
| Video Preview (middle) | The picture at the cursor, its transport buttons, quality and guides. |
| Master Bus (right) | The master faders, meters, Master FX and monitoring. You can hide it with **View › Master Bus**. |
| Timeline (bottom) | Tracks and events, the ruler, markers and regions, and a toolbar along the bottom edge. |

You can drag the dividers between areas to resize them, and **View › Window Layouts** switches between arrangements made for editing, effects work or audio (Ctrl+Alt+D brings back Default Editing). On a narrow screen like a phone, the side pane and Master Bus open over the preview instead of beside it.

## Your first edit, step by step

Here is the quickest way to get from nothing to a finished file, so you can see how the pieces connect:

1. Choose **New Project** in Welcome (or File › New Project, Ctrl+Alt+N).
2. Press **Ctrl+I** (File › Import Media…) and pick a video, or drag files from your file manager into Project Media. They appear as media entries; nothing is copied.
3. Drag an entry from Project Media onto the timeline. Or select it and press **Enter** (Add at Cursor), which is handy on a touch screen.
<<<<<<< Updated upstream
4. Press **Space** to play and again to stop. A click in the ruler or on the timeline moves the cursor there.
=======
4. Press **Space** to play and again to pause (or to stop and go back to where you started: see [Preview and render](preview-and-render.md#the-video-preview)). A click in the ruler or on the timeline moves the cursor there.
>>>>>>> Stashed changes
5. Put the cursor somewhere in the event and press **S** to split it. Click the right half and press **Delete**: that is your first cut.
6. Changed your mind? **Ctrl+Z** undoes it, and **Ctrl+Y** brings it back. Every action is one undo step.
7. Press **Ctrl+S** to save the project as a `.sbx` file.
8. Press **Ctrl+M** (File › Render As…), choose MP4 and render. The finished video is saved to the file you pick, or downloaded if your browser cannot write to a chosen file.

From here, the [Timeline](timeline.md) chapter explains editing in depth, [Video effects](video-effects.md) covers Pan/Crop and FX, and [Projects](projects.md) explains how saving and recovery work so you never lose an afternoon of work.

## Where to go next

Press **F1** at any time to open this guide inside the editor. It is a floating window, so you can keep editing beside it, and the search box at the top searches every chapter and the reference at once. The **Reference** part lists every keyboard shortcut (also under **Help › Keyboard Shortcuts**, or the **?** key), every effect, transition and generator with a short description, and what your browser can do. Those lists come straight from the program, so they always match the version you are running.
