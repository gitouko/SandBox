# Troubleshooting

Things go wrong sometimes, especially in an alpha. The good news is that SandBox is built so that most problems are loud and safe rather than quiet and destructive: when something fails, it says what failed and leaves your files and projects as they were. This chapter goes through the usual problems, what they mean and what to do about them.

## The editor does not start

If the editor cannot start, you get a page titled **The SandBox editor could not start** instead of an empty screen. It says roughly what happened (for example, part of the editor could not be loaded from the site, or something failed while it was building the workspace), and it offers:

- **Retry**, which reloads the page. This is always safe: a failed start has not touched your projects, autosaves or settings, so nothing is lost by trying again.
- **Help and troubleshooting** (this page) and **SandBox home page**.
- **Details for a bug report**, with a short text describing the version, how far startup got, the problem and what your browser supports. Nothing is sent anywhere; you can read it and copy it into a report.

A common cause is a new version being published while the page was opening; Retry usually fixes that. If it keeps failing, try a private window (which starts without the site's stored data) and report it with the details. If you see **Still starting…**, the editor is taking unusually long; it may still finish, or Retry and Help are there.

A different page, **The SandBox editor cannot run in this browser**, means the browser is missing something the editor needs, and it lists what. That is not a crash: see [Devices and browsers](devices.md) for which browsers have everything. The Help pages work in any browser.

If you run SandBox from its source code yourself, install it with `npm ci` and start it with `npm run dev`, then open `http://localhost:5173/editor/`. The editor needs that `localhost` address or `https://`; opening the HTML file straight from a folder does not work.

## Media is "not connected" or will not play

**Not connected** means the project points to a file that is not where it was, or that this browser cannot reopen by itself after a reload. Choose **Reconnect** in the notice (Chrome and Edge remember files you picked) or **Locate…**, or use **File › Locate Missing Media…** with **Search a Folder…**. Details are in [Media](media.md#when-media-is-missing).

If a file is connected but shows nothing or plays silence, the browser probably cannot decode its codec; the message when it was imported names the codec (HEVC is the usual one). Check **Help › Reference › This browser**. Converting the file to H.264 video with AAC sound in an MP4 almost always fixes it (see [Media](media.md#if-a-file-will-not-decode)).

## Sliders or controls look wrong

In SandBox 0.3.1, Firefox drew the effect and track sliders without their track, so only a loose round handle showed. 0.3.2 draws them in Firefox as in other browsers. If a control still looks wrong or overlaps another one, note the browser, device and the **Control size** setting and report it (below); typed fields next to every slider always take exact values.

## The sound is out of sync

If the sound of a clip drifts or starts too early or late compared with VEGAS, first check whether it is a render made by **SandBox 0.2.7 or older** that you put back into a project. Those renders do not say where their sound starts, so their sound is read about 44 ms late. Set **Sound starts at sample** to `0` in that entry's Media Properties, or render it again with the current version ([VEGAS projects](vegas-projects.md#rendering-a-project-into-itself-teox-and-powers) explains why). If it is something else, a bug report with the clip's details helps a lot.

## A render failed or looks wrong

A render stops with a message rather than producing a broken file. Typical reasons:

- **A media file is offline or cannot be decoded** at some point in the project. The message names it and the time; locate or replace it and render again.
- **The format is not available** in this browser (for example AAC or FLAC encoding). Pick another format, or check **Settings › Import & Rendering** to see what this browser can write.
- **The disk or the browser's storage is full**, which matters most for long renders in browsers that download them. Free some space, or render a shorter range.
- **You cancelled it.**

In every one of these cases, **the destination file is left exactly as it was** (or, where the browser had to create it first, left empty so you can delete it). If a render *succeeds* but looks different from the preview, that should not happen, because both use the same path, so please report it with the project's details. One exception to know about: an imported VEGAS project can contain native effects SandBox keeps but does not render, and Render As lists them before you start.

## A message about graphics where the picture should be

SandBox draws with your graphics hardware, through the browser. Some drivers, on phones especially, refuse a piece of that work, and until 0.3.3 one refusal was enough to keep the whole editor from starting. Now the editor starts anyway, and you can open, edit and save your project whatever happens:

- If the driver refuses **one effect** or transition, a notice names it, the preview leaves it out, and a render that needs it stops with a message instead of making a wrong file.
- If it refuses something every picture needs, the preview says **This device's graphics cannot draw the preview**, with **Try again** (some drivers only refuse once) and **Details**, a short text about your graphics driver and what it refused, without anything about your project or files. **Help › Report a Bug** includes the same details. If you see this, that text is exactly what we need to fix it for your device.

## The picture went black or frozen

If the graphics driver resets or the computer sleeps, the browser can take away SandBox's graphics context. SandBox says **The graphics context was lost; waiting for the browser to restore it**, and then **Graphics restored** when it comes back. Your project is not affected. If it does not come back, save the project and reload the page.

## Storage problems

SandBox keeps settings and recovery copies in the browser's own storage. If storage is full or blocked (private windows, strict privacy settings, cleaning tools), you get a warning such as **Autosave could not be written**, and **Settings › Storage & Recovery** shows what failed and how much space is used. Your open project is still fine, but it is only safe once you **save it to a file**. **Ask the browser to keep this site's storage** in the same place makes it less likely that the browser clears it on its own. SandBox never clears your storage to "fix" a problem.

## Projects from other versions

A project from an older SandBox opens as it was, and saving over it asks first. A project from a *newer* SandBox than yours is refused with a message saying so, instead of being opened wrongly; use the newer version. See [Projects](projects.md#project-files-from-other-versions).

## Updating safely

When a new version is published, an open editor tells you (at most once an hour) but never reloads by itself. Choose **Reload** when it suits you: with unsaved changes, SandBox first stores a recovery copy and only reloads once it is stored, and if it cannot store one, it stays and offers Retry, Save Project or Cancel ([Projects](projects.md#when-a-new-version-of-sandbox-comes-out) has the details). If a tab that has been open for a long time shows errors after an update, save your project and reload that tab.

Occasionally the editor may be **paused for maintenance**. The homepage and Help stay up, and a SandBox tab that is already open keeps working, so save your project to a file there. Your projects, autosaves and settings are kept in your browser and on your computer; maintenance does not touch them.

## Privacy

SandBox has no account, no tracking and no telemetry. Your media, projects and renders never leave your device. The only network requests the editor makes are for its own files and, now and then, the site's own version file to see whether an update is out. Bug reports are never sent automatically: you choose what to share.

## Reporting a problem

**Help › Report a Bug or Send Feedback…** explains where to report (SandBox's public issue tracker on GitHub; posting there needs a free GitHub account) and what helps: what you did step by step, what you expected, what happened instead, and whether it happens again. It also offers **optional diagnostics**: your browser and device, what it can decode and encode, the state of storage, the shape of the project and recent error messages. Names of files, media and tracks and paths on your computer are replaced before you see them, and you can read and change everything before copying it into your report. Attach project files or media only if you are happy for them to be public.
