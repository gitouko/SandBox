<p align="center"><img src="docs/images/readme-banner.png" alt="SandBox" width="501" height="200"></p>

SandBox is a free, open-source video editor that runs in your browser, made for YouTube Poops, YTPMVs, logo edits and pretty much any other kind of creative editing. If you know VEGAS Pro, a lot of it will feel familiar on purpose (tracks and events, Pan/Crop, FX chains, compositing, keyframes), and it can open your old `.veg` projects too. There is nothing to install and no account, and your media is **never uploaded**: SandBox reads your files where they are and renders on your own computer.

<<<<<<< Updated upstream
**Status: public alpha, 0.3.1 (release candidate).** It works well on real projects, but it is still changing, so save your projects to files and keep your original media. The address of the hosted editor will be listed here once it is published; until then you can run it yourself (below).
=======
**Status: public alpha, 0.3.2.** It works well on real projects, but it is still changing, so save your projects to files and keep your original media. The hosted editor is at **https://sandbox-editor.pages.dev/**, and you can also run it yourself (below).
>>>>>>> Stashed changes

Join Our Official Discord Server for more info: https://discord.gg/SsmKWc9YEn

## What it can do

- **Edit on a multitrack timeline:** events, takes, groups, fades and crossfades, snapping, markers, regions, Auto Ripple, Paste Repeat, and undo for every change.
- **Open VEGAS Pro projects** (`.veg`) as SandBox projects. The `.veg` is only read, never changed, and a compatibility report tells you what came across and what did not.
- **Effects everywhere:** 74 Video FX, 49 Audio FX, 25 transitions, 8 media generators and 3 custom compositors, with keyframes and presets; Pan/Crop with masks, Track Motion, 15 compositing modes and parent tracks.
- **Real audio work:** pitch, playback rate and reverse, event, track and master effects, envelopes and a master bus with meters.
- **Render** to MP4 (H.264 with AAC sound, or Opus where the browser has no AAC encoder), WAV (16, 24 or 32-bit float) and FLAC, at your own sizes and rates.
- **Make it yours:** any accent color, touch-sized controls, window layouts, saved render setups and presets, and a backup file to take your settings to another browser.

## Browsers and devices

SandBox measures what your browser can actually do instead of guessing from its name (Help › Reference › This browser shows it). Here is what has really been tested so far:

| Browser | Status |
|---|---|
<<<<<<< Updated upstream
| Chrome and Edge on Windows | The main platform: editing, VEGAS imports and renders. |
| Chrome on Linux | Checked by the automated browser tests; MP4 sound is Opus there. |
| Safari 26+ (Mac, iPad, iPhone), Firefox 130+ on a computer, Chrome on Android | Should have what the editor needs, but **not tested on real devices yet**. Renders are downloaded rather than saved to a chosen file. |
| Firefox on Android | Cannot run the editor (no WebCodecs); the homepage and Help work. |
=======
| Chrome and Edge on Windows | **Recommended.** The main platform: editing, VEGAS imports and renders. |
| Safari on an M1 iPad | **Highly recommended** for what was tested there: a VEGAS project opened, its media replaced, edited and rendered (iPadOS 27.2.1). Other iPads are not tested yet. |
| Safari on iPhone | **Not recommended for now:** it opens, but the controls are cramped on a phone (tested on an iPhone 16 Pro). A phone layout is planned. |
| Firefox on a computer | Sliders fixed in 0.3.2; otherwise not tested on real hardware yet. Renders are downloaded, MP4 sound is Opus, and HEVC video does not decode. |
| Chrome on Linux | Checked by the automated browser tests; MP4 sound is Opus there. |
| macOS browsers, Opera, Chrome on Android | **Not tested yet.** |
| Firefox on Android | Not tested; when last checked it lacked the video decoding the editor needs. The homepage and Help work. |
>>>>>>> Stashed changes

The full picture, including touch gestures and known limits on phones and tablets, is in [Devices and browsers](help/devices.md).

## Help and feedback

The guide is in [help/](help/getting-started.md), and the same chapters are inside the editor (F1) and on the site under `/help/`. Start with [Getting started](help/getting-started.md). Found a bug or have an idea? Use **Help › Report a Bug or Send Feedback** in the editor, or go straight to the [issue tracker](https://github.com/gitouko/SandBox/issues).

## Running it yourself

You need **Node.js 22.18 or newer** (the version in `.node-version` is the one the checks use). Then, in the project folder:

```sh
npm ci             # installs exactly what package-lock.json lists, for your system
npm run dev        # homepage at http://localhost:5173/, the editor at /editor/, Help at /help/
```

That works the same on Windows, macOS and Linux, including in folders whose names have spaces or other characters. Open the editor at `http://localhost:5173/editor/`: it needs `localhost` or `https://`, so opening the HTML files straight from a folder does not work.

```sh
npm test           # unit tests (Node's own test runner)
npm run check      # type checks
npm run build      # type checks, then the static site into dist/
npm run preview    # serves dist/ at http://localhost:4173/ to try the built site
```

`dist/` is a static site that any HTTPS host can serve. The official site runs on Cloudflare Pages, whose maintenance switch is a Pages Function (`functions/`) that a plain static host does not run; how it is published, only with the owner's approval, is in [docs/release.md](docs/release.md). Contributors: start with [AGENTS.md](AGENTS.md) and [docs/architecture.md](docs/architecture.md).

## License

SandBox is free software under the GNU General Public License, version 3 or later ([LICENSE](LICENSE)). Third-party components and their licenses are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
