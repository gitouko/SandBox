# Settings and configurations

SandBox keeps all of its application settings in one window, **Settings & Configurations**, so you never have to hunt through menus to find where something lives. Open it with **Ctrl+,**, from **Options › Settings & Configurations…**, the settings button in the toolbar, or the Welcome window. Changes apply immediately and are remembered by this browser.

A settings window can be confusing if you do not know what a setting actually affects, so every setting here says three things: what it does, where else you can change it (a menu, a key or a toolbar button, which are always the very same setting), and how far it reaches. Most settings only change the interface or what you hear while editing; the few that change your **rendered files** are marked as such. Settings that belong to the open *project*, such as its size, frame rate, grid or ruler, are not here at all: they are saved with the project and undone with it, and the window links to **Project Properties** for them (see [Projects](projects.md#project-properties)).

The search box at the top finds a setting by any word in its name or description. Each group also has a **Restore defaults** button that resets only that group.

## The eight groups

| Group | What is in it |
|---|---|
| Appearance | The theme, the background and accent colors, and the control size. |
| General | The Welcome window at startup, update notices, and Live Preview of proposed changes. |
| Editing | Quantize to frames, free audio-only edits, snapping and what it snaps to, Ignore Event Grouping, Auto Ripple and its mode, the Time Stretch/Compress tool, velocity envelopes, the Project Media view, and the Pan/Crop box aspect lock. |
| Preview & Performance | What Space does while playing (Play/Pause or Play/Stop), preview quality, status bar, grid and safe areas, and a table of what this browser can decode and do with files. |
| Audio | Bypass All Audio FX (this one *does* affect renders), Mono and Dim with its level, the metronome and its volume and accent, linked master faders, meter range and track meters. |
| Import & Rendering | The WAV bit depth Render As starts with, what this browser can encode, your render setups, new-project defaults and default track properties. |
| Workspace | Whether the effect browsers show their descriptions, whether the Master Bus panel shows, and your window layouts. |
| Storage & Recovery | The state of the browser's storage, recoverable projects, settings profiles, backup and restore, and resets. |

## Theme, accent color and control size

SandBox is dark unless you say otherwise. **Theme** in Settings › Appearance has four choices:

- **Dark**, the look it always had.
- **Light**.
- **Custom background**: any color you want. Pick it with the picker, type it as `#rrggbb`, `#rgb` or three numbers from 0 to 255, or start from one of the suggestions. You only choose the background; the panels, fields, lines and text are worked out from it so that everything stays readable, whether you go for light gray, pure black or bright pink. You see it at once while you try colors, **Undo** goes back to what you had when you opened the window, and the color is remembered when you switch to another theme.
- **Same as this device** follows the light or dark setting of your computer, phone or tablet.

The theme only changes the editor. Your pictures, effects and renders are the same in every theme, and so are the colors of tracks and events. The area right around the preview picture stays a neutral gray even with a colorful background, because a colored frame around a picture changes how you see its colors.

The **accent color** is the color of selections, focus outlines, active switches and primary buttons. Pick any color with the picker, type it as `#rrggbb`, `#rgb` or three numbers from 0 to 255, or choose one of the suggested accents; **Reset** brings back the default blue. The window previews it on sample controls as you go. It only ever changes the interface: pictures, effects, renders and track colors never change with it. Colors that would get lost against the background are made lighter or darker where they are drawn as thin lines or text, so selections stay visible.

**Control size** has three options. **Compact** suits a mouse and gives the timeline the most room. **Touch** makes buttons, fields and menus larger for fingers and pens. **Automatic** picks Touch when the device has no mouse, which is usually right.

## Window layouts

Layouts remember how the workspace is arranged: pane sizes, which side tab is open, the Master Bus and its meters. SandBox comes with **Default Editing** (Ctrl+Alt+D), **FX Editing** and **Audio Editing** (Alt+2 and Alt+3). Arrange things the way you like and use **View › Window Layouts › Save Layout As…** to keep it; your own layouts get Alt+4 onwards. In **Settings › Workspace** you can apply, rename, duplicate and delete them, or restore the default arrangement.

## Render setups, project defaults and track defaults

**Render setups** are the output sizes, frame rates and formats you saved from Render As. **New-project defaults** are what File › New Project starts with; you set them by ticking *Start all new projects with these settings* in Project Properties. **Default track properties** are what new tracks start with; set them from a track's menu with **Set Default Track Properties…**. All three can be reviewed and reset in Settings › Import & Rendering.

## Settings profiles

A **profile** is a named snapshot of the settings in this window (not layouts, render setups or presets). They are handy if you switch between setups, say a desk with a mouse and a tablet with a pen. **Save the current settings as a profile…** creates one; **Apply** switches to it, and profiles can be renamed, duplicated and deleted.

## Backing up and restoring

Your settings, layouts, setups and presets live in this browser only. If you clear the browser's data, switch browsers or move to another computer, they do not come along by themselves, so it is worth keeping a backup file. **Settings › Storage & Recovery › Back up to a file…** saves any of these, which you choose one by one:

- Application settings
- Settings profiles
- Workspace and window layouts
- New-project defaults
- Default track properties
- Render setups
- Effect and motion presets (Video FX, Audio FX, transition, generator, compositor and Track Motion presets)

**Restore from a file…** reads a backup, shows what it contains, and lets you pick which parts to restore and how lists are combined: merge and keep yours where both have the same name, merge and let the backup win, or replace yours entirely. **Projects are never changed** by a restore, and nothing is written until you choose Restore. A backup made by a newer SandBox restores the parts this version understands and leaves the rest alone; a damaged file is reported instead of half-applied.

## Resetting

Besides each group's Restore defaults button, **Settings › Storage & Recovery › Reset** has **Restore all settings** (every setting in this window back to SandBox's defaults) and **Clear recent projects** (only the list; the files are never touched). Each reset asks first and changes only what it names. Resets never touch projects, autosaves or media.

## Where settings are kept

Settings are stored by your browser for the exact address you opened SandBox from. That has two consequences worth knowing. First, another browser, or a private window, starts with the defaults. Second, a different address, such as a private preview of a new version or a copy you run yourself on `localhost`, has its own separate settings and autosaves. Settings changed in one tab are picked up by your other SandBox tabs at the same address, so two tabs never fight over them.
