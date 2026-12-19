# Projects, saving and recovery

A SandBox project is everything about your edit: the tracks, events, effects, keyframes, settings and where each media file is used. It is saved as a small `.sbx` file. The thing that surprises people most is that a `.sbx` file **does not contain your media**. It only remembers which files you used and how, a bit like a recipe that says "use this clip from 1.2 s to 3.4 s, flipped, with a blur". That keeps project files tiny and quick to save, but it also means that if you move, rename or delete the media, the project has to be told where it went (see [Media](media.md#when-media-is-missing)).

## New, open, save and Save As

These live in the **File** menu and the toolbar, with the usual keys:

| Command | Key | What it does |
|---|---|---|
| New Project | Ctrl+Alt+N | An empty project with your new-project settings. |
| Open Project… | Ctrl+O | Opens a `.sbx` file, or a `.veg` file (which is imported; see [VEGAS projects](vegas-projects.md)). |
| Save | Ctrl+S | Writes the project to its file, or asks for one the first time. |
| Save As… | Ctrl+Shift+S | Writes a copy under a new name or place; the project then belongs to the new file. |
| Rename Project… | | Renames the project's file in place where the browser allows it, otherwise saves it as a copy under the new name. |

The name of the project is at the top right of the workspace and in the browser tab. When there are changes that are not in the file yet, a dot appears in front of it (**• Untitled.sbx**). Saving only writes what was there when you pressed Save, so an edit you make while a save is running stays unsaved until the next one, which is exactly what you want.

How saving works depends on your browser. In Chrome and Edge on a computer, SandBox can write straight into the file you chose, and Save keeps updating that same file. The browser first writes a temporary copy and only replaces your file once the new one is complete, so a failed save leaves the old file as it was. In browsers without that ability (Firefox, Safari, and phones and tablets in general), every Save **downloads** a fresh `.sbx` file instead, usually to your Downloads folder. That works fine, it just means you end up with several copies, so keep an eye on which is newest.

## Recent projects

Projects you open or save are listed in the File menu and in the Welcome window, up to 15 of them. This only works in browsers that can reopen files later (Chrome and Edge on a computer). Reopening may ask for permission again, because the browser checks that you still want SandBox to read that file. **File › Clear Recent Projects** empties the list without touching any files.

## Autosave and recovery

SandBox keeps a recovery copy of your project in the browser's own storage about a second and a half after each change, and again whenever the tab is hidden or closed. If the browser crashes, the computer restarts or you close the tab by accident, the next start offers that work under **Continue where you left off** in the Welcome window (or as a notice, if you turned Welcome off). Each tab keeps its own recovery copy, so two projects open in two tabs never overwrite each other, and a tab that is still open keeps its copy for itself.

Autosave is a safety net, not a place to keep your work. The browser's storage can be cleared by you, by cleaning tools or by the browser itself when the disk is full, and private windows usually throw it away when they close. **The durable copy of your project is a saved `.sbx` file.** If storage is not available at all, SandBox says so at startup and in **Settings › Storage & Recovery**, where you can also see when the last autosave was written and how much space the site uses.

When you restore a recovery copy, SandBox opens it as the current project and only removes the old copy after it has written its own, so the work is never in no copy at all. **Discard** in Welcome removes a copy for good (it asks first when the work was never saved to a file).

## When a new version of SandBox comes out

Now and then the editor checks the site for a newer version and tells you when there is one. It **never reloads by itself**. When you choose **Reload**, a project with nothing unsaved reloads at once. If there are unsaved changes, SandBox first asks, then stores a recovery copy and reloads only after that copy is safely stored. If the browser refuses to store it (storage full or blocked), it stays put, says why, and offers **Retry**, **Save Project**, **Reload Without Saving…** (which asks again, because that really does lose the changes) or **Cancel**. You can turn the notices off in **Settings › General**.

## Project files from other versions

Project files carry a format number. SandBox opens every older format with the meaning it had, and **opening a project never rewrites it**. If you save over a file that an older SandBox wrote, SandBox asks first, because the newer format will not open in that older version; choosing Cancel saves a copy under a new name instead. A project saved by a *newer* SandBox than yours is refused with a message rather than opened wrongly. SandBox 0.3.3 writes project format 15; 0.2.8 to 0.3.2 wrote format 14.

## Project Properties

**File › Project Properties…** (or Alt+Enter with nothing selected, or the properties button under the preview) holds the settings that belong to this project and are saved and undone with it:

- **Video:** a template, width and height, frame rate (from the list or a custom value such as `59.94` or `60000/1001`, up to 240 fps), rendering quality (Good or Best), video levels, picture placement (SandBox's own or as VEGAS places the first and last pixels), and the resample mode (disable resample, frame blend or smart resample) for media whose frame rate differs from the project's.
- **Audio:** the sample rate and the master bus mode.
- **Ruler:** the time format, the ruler's start time, tempo and meter (beats per minute and per measure), and the grid spacing used for snapping.
- **Missing plug-ins:** what to do with effects SandBox does not have in an imported VEGAS project (see [VEGAS projects](vegas-projects.md#missing-plug-ins)).

Tick **Start all new projects with these settings** to make them the defaults for File › New Project. Changes in the window are previewed while it is open (with Live Preview on) and become one undo step when you apply them.

## A good habit for real projects

Overall, the safest setup is boring but reliable: keep each project's media in its own folder, save the `.sbx` next to it, and save often. When you finish something important, keep a copy of the `.sbx` somewhere else too (it is small). Your settings and presets can be backed up separately from **Settings › Storage & Recovery › Back up to a file…** (see [Settings](settings.md#backing-up-and-restoring)).
