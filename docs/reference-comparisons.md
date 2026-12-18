# Reference comparisons (0.2.7)

`tests/e2e/compare_reference.py` measures how close SandBox's own frames and sound are to VEGAS
renders of the same native projects. It is a measuring tool, not a test: it prints and writes
numbers, never a pass or fail. Every fidelity figure in [status.md](status.md) and
[veg-format.md](veg-format.md) since 0.2.7 comes from it.

The fixtures are private engineering evidence: the owner's `.veg` projects, the clip they were
remade with, and VEGAS's renders of them. They live in the git-ignored `tests/e2e/media/` and are
never committed, built into the app or redistributed.

## The manifest

`tests/e2e/media/reference/manifest.json` (git-ignored) names the fixtures:

```json
{
  "<fixture>": {
    "project": "veg/<name>.veg",
    "clip": "<the media every file of the project is replaced by>",
    "vegas": "<VEGAS's render of the project, in reference/>",
    "rate": [30000, 1001],
    "renders": { "<name>": { "file": "<an earlier SandBox render>", "every": 1 } },
    "lead": 2112,
    "audioRate": 48000
  }
}
```

- `rate`: the render's frame rate, as a fraction. Frames are compared at the render's own times.
- `lead`: samples of encoder priming at the start of VEGAS's AAC sound, at `audioRate`. VEGAS's
  AAC files carry 2112 at 48 kHz (scan's file: 2138 at the 48 kHz equivalent). The sound is
  compared after that many samples are removed from VEGAS's file; SandBox's own sound has none.
  This is how the comparison lines the two up. It is **not** a correction SandBox applies to the
  project's audio: no event is moved by 44 ms, globally or otherwise.
- `renders`: earlier SandBox renders, measured with `--old=NAME` beside the current engine.

## How it measures

- Frames are drawn by the real engine (`tests/browser/reference.html`, through Vite, in Chrome)
  at the render's own times, at one common size (`--size`, default 640 × 360; VEGAS's frames are
  averaged down to it with ffmpeg's area filter, its own range and matrix applied). No alignment,
  shift or gain is applied to either picture.
- Per frame: PSNR of luma and of RGB. Summaries: mean, median and the worst places.
- Sound (`--audio`): correlation and level per second, after the AAC lead is removed from VEGAS's
  file; time-stretched sections (élastique in VEGAS) keep their spectrum and level but not their
  wave form, so correlation cannot judge them.
- `--variant` draws a changed project (an effect off, a track alone) to find which part of a
  project makes a difference; `--at` says what makes given frames; `--sheet` writes a contact
  sheet of the worst places.

## Finding a mismatch

1. Run the fixture at a small size with `--sheet=12` to see the worst places.
2. `--at=S,...` on them lists the events, effects and settings drawing those frames.
3. `--variant={"off":["track-fx"]}` and the like switch parts off until the difference moves.
4. A controlled project with only that feature, compared on its own, confirms the rule.
5. An unrelated configuration checks the rule does not depend on the fixture.

Corrections follow AGENTS.md: a changed processor is a new kind (the old one stays for the
projects that have it, offered through Re-evaluate), and no rule may depend on fixture names,
native event numbers, timeline positions, titles or the owner's file names.
