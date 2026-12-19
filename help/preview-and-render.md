# Preview and render

SandBox draws the preview, plays the project and renders the final file through **one and the same path**. That is a big deal for an editor like this: what you see in the preview is what ends up in the render, effects, masks, compositing and all. The preview may draw at a smaller size to stay smooth, but it never takes shortcuts with *what* it draws.

## The Video Preview

<<<<<<< Updated upstream
The preview shows the frame at the cursor. Its transport buttons play (**Space**), stop, step a frame (**Left/Right**) and jump to the start or end (**Home/End**); the loop button (**Q**) repeats the time selection. Above the picture, a row of buttons gives you:
=======
The preview shows the frame at the cursor. Its transport buttons play (**Space**), stop, step a frame (**Left/Right**) and jump to the start or end (**Home/End**); the loop button (**Q**) repeats the time selection.

**Stop** ends playback and puts the cursor back where that playback started, so you can listen to the same part again and again. **Pause** (the play button while playing) leaves the cursor where it is. What **Space** does while playing is your choice: the button with the space bar on it, beside the loop button, switches between **Play/Pause** (Space pauses, the default) and **Play/Stop** (Space stops and goes back), and so does **Settings › Preview & Performance › Space bar during playback**. Home still goes to the start of the project.

Above the picture, a row of buttons gives you:
>>>>>>> Stashed changes

| Button | What it does |
|---|---|
| Preview quality | **Automatic** fits the size of the preview; **Full**, **Half** and **Quarter** are fixed. Renders are always at full quality, whatever this says. |
| Grid and safe areas | A grid, and action-safe (90 %) and title-safe (80 %) frames, to help you place things. Preview only: never rendered or in snapshots. |
| Before/after | Shows the left half without the Video Output FX and the right half with them, so you can judge a color grade. Preview only. |
| Full screen | The preview fills the screen; **Esc** leaves. |
| Status bar | The project, preview and display sizes, the current frame and the measured update rate. |
| Video Output FX | Effects on the whole project's finished frame (see [Video effects](video-effects.md#where-effects-can-go)). |
| External Video Preview | The picture in its own browser window, for a second monitor. |
| Snapshots | **Copy Snapshot** puts the current frame at project size on the clipboard; **Save Snapshot…** saves it as PNG (optionally transparent) or JPEG. |

The selected video event under the cursor shows a box on the preview that you can drag, scale and rotate to edit its Pan/Crop directly. Those handles are drawn on top of the picture and never appear in a snapshot or render.

If playback stutters, lower the preview quality or close effect-heavy windows you do not need. Playback skips frames to keep time with the sound rather than slowing everything down, so a busy part may look choppy while the render will still be perfect.

## Render As

Press **Ctrl+M** or choose **File › Render As…**. The window has everything for one render:

- **Format** (see the next section).
- **Range:** the **Entire project**, or the **Time selection** when you have one. **File › Render Time Selection…** and a region's **Render Region…** open the window with that range already chosen.
- **Output:** the project's own size and frame rate, one of your saved setups, or a custom width, height and frame rate. When the output has a different shape from the project, **Fit** chooses between keeping the shape with black borders and stretching to fill.
- **Video bit rate** in Mb/s (0 picks one from the size and frame rate), WAV bit depth, and **Render without sound**.
- **Save Setup…** keeps the output settings under a name, so your usual YouTube or Discord size is one click away next time. Setups can be renamed, duplicated and deleted in Settings › Import & Rendering.

Before you start, the window shows what will be rendered and how big the file is likely to be. If media is missing, or an imported VEGAS project still has parts SandBox does not render, it says so first (see [VEGAS projects](vegas-projects.md#the-native-compatibility-report)).

## Formats

| Format | Details |
|---|---|
| MP4 | H.264 video with AAC sound. Where the browser has no AAC encoder (Firefox, and Chrome on Linux, for example), the sound is Opus instead. |
| WAV | Uncompressed stereo at 16-bit, 24-bit or 32-bit floating point. Written by SandBox itself, so it works everywhere. |
| FLAC | Lossless compressed audio, where the browser can encode it. |
| MP3, WMV, AVI | Listed but unavailable: MP3 needs an encoder extension that is not part of SandBox yet, and browsers have no WMV or AVI writer. |

Which of these your browser can actually write is measured in **Settings › Import & Rendering** and **Help › Reference › This browser**. MP4 renders with AAC sound state exactly where their sound starts, so putting a render back into a project lines up perfectly (see [VEGAS projects](vegas-projects.md#rendering-a-project-into-itself-teox-and-powers)).

## While it renders

The render window shows the frame it is on, the speed in frames per second and roughly how long is left. You can keep the window open and watch, or let it work. **Cancel** stops the render at any time, and here is the important part: **a cancelled or failed render never changes the destination file.** In Chrome and Edge, SandBox writes to a temporary copy that only replaces your file once the render is completely finished. If something goes wrong, for example a media file cannot be decoded halfway through, the render stops with a message that says what failed, and your existing file stays exactly as it was.

## Where the finished file goes

In Chrome and Edge on a computer, you pick the file before the render starts and SandBox writes straight into it. In browsers that cannot write to a chosen file (Firefox, Safari, and phones and tablets in general), the render is **downloaded** when it finishes, usually to your Downloads folder, and the window has a **Download** button in case the browser did not start the download by itself.

So that long renders do not have to fit in memory, those browsers stream the render to a temporary file in the site's own private storage on your device, then hand it to the download. That temporary file stays until the next render or the next start, and then it is removed. Where even that is not available, the render is held in memory, and the window tells you which way it will go. Very long renders need free disk space either way, and the window warns you when a render may not fit.

## Checking your render

Always give an important render a quick look in a normal video player before you post it or delete the project: play the start, the end and the busiest part, and check that the sound lines up. If something looks different from the preview, that is a bug worth reporting (see [Troubleshooting](troubleshooting.md#a-render-failed-or-looks-wrong)).
