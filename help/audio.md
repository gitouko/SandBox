# Audio

Sound is half of a YTP and pretty much all of a YTPMV, so SandBox treats audio as seriously as the picture. Audio can be changed at three levels, the event, the track and the master, and it helps to know which one you are touching. Every event, track and master effect you hear in playback is also exactly what ends up in a render, with a few clearly marked monitoring tools being the only exceptions.

## Audio events

An audio event plays a piece of a file. Its main controls are right on the timeline:

- **Gain:** drag the level line near the top of the event down to make it quieter; double-click it to reset. Event Properties takes an exact value.
- **Fades:** drag the small handles in the event's top corners. The fade's curve (Linear, Fast, Slow, Smooth, Sharp) is in Event Properties.
- **Channels:** right-click › **Channels** chooses **Both**, **Left Only**, **Right Only**, **Combine** (both sides get the halved sum) or **Swap**.
- **Pitch:** with audio events selected, **=** and **-** raise and lower the pitch by a semitone, **Shift** with them by an octave, **Ctrl** with them by a cent, and **Ctrl+Shift+=** (or **-**) resets it. Event Properties takes any value in semitones and cents. Without a keyboard, use **Pitch** in the timeline toolbar (or **Edit › Event Pitch…**): buttons for a cent, a semitone and an octave up or down move each selected event from its own pitch, the field sets one value for all of them, and **Reset to 0** goes back to the original. This is the event's own pitch, the same one the keys change, not an effect in its chain.
- **Playback rate and reverse** work as for video (see [The timeline](timeline.md#speed-reverse-and-velocity)). With **Preserve Pitch** on, a faster or slower event keeps its pitch; with it off, pitch follows the rate like a tape.

Pitched audio is always processed before it is played, so you never hear an unshifted version slip through. On long pitched events, playback may wait a moment after a jump while the next part is prepared.

## Stretching and pitching a sound

When an event is stretched or its pitch is changed, SandBox has to rebuild the sound, and there is no single best way to do that. Speech, a drum loop and a pad all want something different. So every audio event has a **stretch method**, in its menu under **Stretch Method** and in Event Properties under **Time stretch and pitch**:

- **Smooth** is what SandBox always used, and what an event has unless you change it. It is good for most music and full mixes.
- **Deep** listens to longer pieces at a time. Low, sustained sounds such as basses and organs stay cleaner; drums get softer.
- **Quick** works on very short pieces. Drums and fast speech stay sharp, but low notes can get rough.
- **Pieces** cuts the sound into small slices and lays them out at the new speed, the old-school sampler way. You can choose from 19 slice lengths. It stutters and buzzes on purpose when you push it, which is exactly the sound of many classic YTPMVs.
- **None** does not try to keep anything: the pitch goes with the speed, like a tape, and the event's own pitch does nothing.

**Preserve formants** holds the character of a voice while its pitch changes, so a raised voice does not turn into a chipmunk, and **Formant shift** moves that character on its own. It works with Smooth, Deep and Quick. Pitch goes up to three octaves each way.

Event Properties also has **Stretched length**, if you know how long the event should be rather than how fast, and says how much of the source it plays.

These are SandBox's own methods. They are not élastique, which is what VEGAS uses and which is a commercial library, so a stretched event will not sound exactly as it did in VEGAS. When a project comes from VEGAS, Event Properties shows what the event had there as **Imported method** and what SandBox uses now.

## Audio Event FX

Right-click an audio event › **Audio Event FX…** for its own effect chain. Effects run on the event's sound in order, before its gain and fades, and before the track's effects. Add them from the **Audio FX** tab the same way as video effects: select events, choose the effect and the preset you want, then Apply (or double-click), or drag it onto an event. The tab has 49 Audio FX in categories such as Pitch, Distortion, Ambience, EQ, Modulation, Dynamics, Restoration and Level; the [Reference](reference:components) lists them all. A few effects change the *timing* of the sound (Vibrato, Gapper/Snipper and the time stretches), so they are available on events only. **Pitch Shift** works on events and on whole tracks, but not on the master.

Every setting of an audio effect can have keyframes, also the ones that were left out before: switches, choices, Pitch Shift's semitones, a tempo, an EQ curve. A switch or a choice changes at its key; a number glides to the next one. Pitch and speed bend smoothly when they glide, like turning a knob on a tape machine.

Splitting an event with effects never changes how it sounds: the parts of a split play as one continuous piece, reverb tails and all.

## Audio tracks

Each audio track has a volume fader and a pan control in its header (double-click either to reset it), plus mute and solo. The track menu adds:

- **Audio Track FX…**: effects on the sum of the track's events, before its volume. VEGAS's usual track effects (Track Noise Gate, Track Compressor and Track EQ) are here, along with any other Audio FX.
- **Pitch Shift on a track:** choose it in the **Audio FX** tab and press **Apply to Track**, or drag it onto an empty part of the track. It pitches everything on the track at once, on top of what each event has. The event's own pitch, a Pitch Shift in the event's effects and a Pitch Shift on the track are three separate things, and they add up.
- **Pan Type**: Balance at 0, -3 or -6 dB, Constant Power, or Add Channels, which decides how panning changes the left and right levels.
- **Invert Phase** (under Switches), which flips the polarity of the track's sound.
- **Show Track Meters** (also View › Audio Track Meters): peak meters in the headers showing what each track sends to the master.

## Track envelopes

Envelopes automate a track over time. **Insert/Remove Envelope** in the track menu adds **Volume**, **Pan** or **Mute** envelopes to audio tracks. Double-click the line to add a point, drag points to change them, and right-click a point to edit its exact value, reset it, delete it or pick the curve to the next point. Envelopes are evaluated sample by sample, so even fast automation sounds smooth. **Hide Envelope** keeps it working but out of the way; **Remove Envelope** deletes it.

## The Master Bus

The Master Bus panel on the right is the last stage everything passes through. It has:

- **Faders** for left and right, from silence (−∞) up to +12 dB, with typed values. The **link** button moves them together, keeping their balance; double-click a fader to return it to 0 dB.
- **M** mutes the master; the **FX** button opens the **Master Audio FX** chain, and the button beside it bypasses the whole chain at once.
- **Pre / Post** switches whether the faders come before or after the Master FX.
- **A** opens the master volume automation.
- **Meters** showing the held sample peaks, with an **overload lamp** that lights up when the mix went over full scale. Click the meters to reset them. The meter range is in Settings › Audio.

Hiding the panel (View › Master Bus) never turns the bus off; it only hides the controls.

## What you hear versus what you render

Some audio tools are for listening only. **Mono** folds playback to mono so you can check how a mix holds up on a phone speaker, **Dim** lowers playback by a set amount (right-click Dim to change it), and the **metronome** (Options › Metronome) clicks at the project's tempo. All three are heard only and **never reach a render**, so you cannot ruin a file by forgetting one on.

**Options › Bypass All Audio FX** is the opposite: it leaves the event, track and master effects out of playback *and* renders until you turn it off. It is handy for comparing with and without effects, but remember to turn it back on before rendering, because Settings › Audio marks it as affecting rendered files for a reason.

## Tips for loud mixes

YTPMV mixes stack a lot of sound, and it is easy to clip. Keep an eye on the master overload lamp while the busiest part plays. It is usually better to lower the tracks (or the master) a little than to push everything to the top, since a mix that clips sounds harsh in the render even if it seemed fine in playback. A compressor on the master can help even things out, and the meters will tell you honestly whether it worked.

## Limits

SandBox's audio is stereo. There is no surround (5.1) output, no separate busses or mixing console, and MP3 cannot be rendered yet (WAV and FLAC can, and MP4 carries AAC or Opus, see [Preview and render](preview-and-render.md#formats)).
