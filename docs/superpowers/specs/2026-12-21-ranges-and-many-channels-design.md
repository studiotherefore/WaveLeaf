# Range import and large channel counts

Design for the WaveLeaf Max for Live device. Written 2026-12-21. Status: approved by the owner on 2026-12-21; built the same day; see `docs/HANDOFF.md` for what is verified.

Working mockup: [many channels](../mockups/2026-12-21-many-channels.html). Open it in a browser. Mockup 2 is the chosen layout and also shows the chosen way to drag a range. Where the mockup and this document differ, this document wins.

Items marked **(call)** were decided by the assistant, not the owner.

## What this is for

WaveLeaf imports whole recordings. Field recordings are often long, and only part of one may be wanted. The owner wants to pick a stretch of the recording and import only that, for all ticked channels, still aligned.

It also has to work for 16 and 32 channel files. Today the device splits into two columns above 8 channels, and into four above 16, where waveforms are not drawn at all, so there would be nothing to drag on.

### Goals

- Drag across the waveforms to choose one time range, shared by every channel.
- Hear exactly what will be imported, from the first moment of the range, at any length. The one permitted exception is the 30 second fallback under Playback, and only for files Live's player can't open.
- Import only that range, with sample bytes copied unchanged.
- Show up to 32 channels with full-width waveforms.
- Hide silent channels automatically on large files, with a quiet way to bring them back.

### Not part of this

- A larger pop-out window, and zooming the waveforms. Planned as the next step.
- Several ranges in one import. One range per import; repeat the import for another take.
- Ranges in the Live Extension.
- Looping, or hearing several channels at once.
- Outputs over 4 GB. The limit now applies to the range, so part of a very long recording can be imported.

### What would make it a failure

- A channel with sound in it is hidden or unticked.
- What is heard differs from what is imported.
- A sloppy click changes the range.
- The device feels more crowded than it does now.

## Approaches considered

**Choosing the range**

| Way | Trade-off |
|---|---|
| A bar above the waveforms, like Live's loop brace | Repeats the timeline the waveforms already show; very little room with 8 rows |
| **Drag in the waveforms** (owner's choice) | Works like selecting time in the Arrangement. Clicks and drags must be told apart, and the range can't be slid along in one move |
| Both | Most ways to do it, most clutter |

**Many channels**

| Way | Trade-off |
|---|---|
| Scroll through everything | Simple, but mostly silence on a 32-channel file |
| **Scroll, silent channels hidden** (owner's choice) | Usually a short list. Needs a reliable silence check |
| Silent channels shrunk to lines | Lines too thin to read or click |
| Larger window | Best for 32 channels, most work. Comes later |

**Preview playback**

| Way | Trade-off |
|---|---|
| Keep writing a temporary file per click | Proven, but a long range means a large file before any sound, and again after each edit |
| **Play the source file directly, with temporary files as a fallback** (recommended to the owner, who approved writing this up) | Instant, any length, reports its true position. Needs a patch change, and has to be tried in Live first |

## How it behaves

### Range

- Press and move more than 3 pixels sideways on any waveform to draw a range. Less than that is a click, which plays. A preview therefore starts when the mouse is released, not when it is pressed.
- The range covers every channel. Inside it, waveforms keep their green; outside, they are grey. A faint tint spans the rows, with an orange line at each edge.
- Pressing within 4 pixels of an edge drags that edge. Edges can cross; start and end swap. Hovering over an edge changes the cursor if `jsui` allows it (its `setcursor` is untested); otherwise the edge brightens.
- Dragging elsewhere on the waveforms draws a new range, replacing the old one.
- The shortest range is 0.1 s. **(call)**
- Dragged edges snap to 0.1 s, so the times shown are the times used. An edge dragged to the first or last 3 pixels goes to the exact start or end of the recording. **(call)**
- With no range, the whole recording is imported, as now.
- Loading another file clears the range.

### The bottom row

To the right of Start and Playhead, in the space the status line uses now:

`▶  0:18.0 – 0:47.0  29.0 s  Clear`

- Click either time to type it. Accept seconds (`47`), `m:ss.s` and `h:mm:ss.s`, with up to 3 decimals. Return or clicking elsewhere accepts; anything unreadable, outside the recording, or that would put the start after the end leaves the time as it was. The existing hidden text editor is moved over the time, as it is for names.
- Typed times keep their decimals and show them. Recordings of an hour or more use `h:mm:ss.s`. If the row runs out of room, drop the length first. **(call)**
- `Clear` is plain dim text, not a button.
- With no range: `▶  Click to listen. Drag to choose a range.`
- Progress takes over the whole space while splitting and importing, as now. Errors and the import result replace the times until the next click anywhere in the device, then the times return. **(call)**

### Listening

| Action | What plays |
|---|---|
| Click a waveform inside the range | That channel from there to the end of the range |
| Click outside the range, or with no range | That channel from there to the end of the recording |
| Click the channel that is playing | Stops |
| Click a different channel | Switches to it, from the point clicked |
| ▶ | The last channel listened to, from the start of the range (or of the recording) to its end, once |
| ▶ while playing | Stops; the button is orange with a square |

- If nothing has been listened to yet, ▶ uses the first ticked channel in the list, or the first channel if none is ticked.
- A stereo pair plays in stereo. A mono channel plays on both sides. Level is unchanged.
- The 30 second limit goes away, except in the fallback below.
- Changing an edge while playing: on release, playback carries on to the new end, or stops if it has already passed it. **(call)**
- Loading a file, importing, or changing the playing channel's stereo pairing stops playback.

### The channel list

- One column at every channel count, up to 32. Rows stay 13 px, 8 visible. The two- and four-column layouts are removed.
- With more rows than fit, a thin scrollbar appears at the right edge of the panel. The mouse wheel scrolls it, and it can be dragged. Its space is always reserved, so waveforms don't change width. **(call)**
- It scrolls by whole rows, because `jsui` appears to have no way to clip a half-visible row. **(call)**
- Scrolling closes an open name editor, keeping what was typed.

### Silent channels

- *Silent* means the channel never reaches -80 dBFS anywhere in the recording. The range makes no difference.
- 8 channels or fewer: silent channels are unticked and stay in the list, as now.
- More than 8: silent channels are unticked and hidden. Dim text after the file name says `20 silent hidden`. Clicking it shows every channel in its original order, and the text becomes `Hide 20 silent`. The count is of rows that are, or would be, hidden. With none, there is no text.
- The choice lasts until another file is loaded.
- Only silent, unticked channels are hidden. Unticking any other channel only dims it. A ticked silent channel stays in the list; if it is then unticked while silent channels are hidden, it goes.
- A stereo pair counts as silent only when both sides are.
- A recording where every channel is silent keeps them all ticked and visible, as now.
- **All** ticks, and **None** unticks, only the channels in the list. Hidden channels are left alone, and are already unticked.
- Long file names are shortened to leave room for the text.
- The stereo ring joins a channel with the next channel number only, as now. If that next channel is hidden, the ring is dimmed and does nothing; showing the silent channels makes it work again. So the list never joins a channel the user can't see, or two channels that aren't neighbours in the recording. **(call)**

### More than 32 channels

- Only the first 32 channels are listed and imported. The status line says `Only the first 32 can be imported.` (the file line already gives the count) **(call)**
- This fixes a fault in the current device: channels above 32 are ticked but never shown, so they are imported without the user seeing them.

### Making the silence check trustworthy

`overview()` reads every sample only up to 256 MB. Above that it reads 96 short samples, about 8 seconds in total at 48 kHz. A 32-channel, 24-bit, 48 kHz recording passes 256 MB in about a minute, so a channel with one short sound can be judged silent.

- Above that size, channels that *look* silent become candidates. They stay ticked and visible, and the text after the file name says `Checking 20 quiet channels`.
- The bridge then reads the whole recording for those channels, in the background. It must let other messages through, and stop if another file is loaded.
- Channels confirmed silent are unticked and hidden (or only unticked, with 8 channels or fewer). Channels found to have sound keep their tick, and their peak and waveform are redrawn from the full read.
- A channel the user has ticked or unticked by hand is never changed by the check. All and None count as changing every channel in the list. This replaces the single `st.touched` flag. **(call)**
- Importing before the check ends is allowed and imports whatever is ticked. **(call)**
- The Live Extension has the same weakness. When its levels are approximate, it should not untick anything. **(call)**

### Importing a range

- The range start lands at Start or Playhead, like a whole recording does. Its position in the original recording is not reproduced as an offset.
- Each file holds exactly the frames from start (included) to end (not included). Times are turned into frames once, by rounding, and the same frames are used for every channel.
- File names gain the range: `<recording>_03_Boom_0m18.0s-0m47.0s.wav`. Whole-recording names don't change. Track names don't include the range. **(call)**
- The Broadcast WAV start time (`TimeReference`, 64-bit little-endian, at byte 338 of the bext chunk) is moved forward by the start frame, so the file's timecode stays true. Other bext bytes are copied unchanged. A whole-recording import is byte for byte what it is today.
- The length check after import compares against the range's length, not the recording's.

## How it is built

### Try these in Live first

These decide parts of the build. Use a throwaway device in an empty Set. It plays audio, so **ask the owner first**.

| Question | If not | Result (Live 12.4.17, 2026-12-21) |
|---|---|---|
| Does `sfplay~ 32 0 1` open 6-channel 24-bit, 32-channel 24-bit and 32-bit float WAVs, and play the right channel? | Use temporary files for the kinds that fail | Yes for all of them, and for 8, 16 and 32-bit, 96 kHz and names with umlauts |
| Does it open RF64, or failing that, play it as raw audio (`openraw`, then `offset`, `samptype`, `srate` and `srcchans` from the header WaveLeaf already reads)? Does that hold past 4 GB into the file? | RF64 uses temporary files, limited to 30 seconds | Yes, opened directly, also 18 minutes into a 5 GB file. Raw playback gave a wrong channel with 32 channels and is not needed |
| Does `seek <start ms> <end ms>` start promptly and stop at the end, and does it send the end bang? | Stop from the position instead | Yes. Sound within about 0.1 s, and the end bang when it stops. A `seek` during playback sends no extra end bang; `0` sends one at once |
| Does the position outlet give milliseconds from the start of the file, also when the file and Live use different sample rates? | Keep the clock-based position | Yes, checked with 48 and 96 kHz files and 18 minutes into a file. It is 0 when nothing plays |
| Does `onwheel` arrive in a device, and with which arguments? (`jsui` in Live 12.4.17 has the handler; it is not in the documentation found.) Does Live also scroll its device chain? | The scrollbar is dragged only | Arrives as `onwheel(x, y, dx, dy, ...)`, with small fractions: the smallest step seen is 1/256. `ondrag` reports the release with button 0, after a drag and after a plain click. Whether Live's device chain scrolls too is still to be checked |
| Does `setcursor` work? | Brighten the edge on hover | It runs without an error, but the left-right shape (8) was never logged, so it is unconfirmed. Do both: set the pointer and brighten the edge |

### Playback

- Replace `sfplay~ 2` with `sfplay~ 32 0 1`: 32 channels, the default buffer size, and a position signal. Its reference allows up to 64 channels.
- A `matrix~ 32 2` picks the channel or pair, with a ramp of about 10 ms so switching doesn't click.
- Open the source once when a file loads, then `seek` for every play. Send `0` before opening another file: `open` alone does not stop the one playing. Read the position about 25 times a second with `snapshot~`, and draw the playhead from it.
- Ignore a position outside the stretch being played; it belongs to the previous one. Do not treat the end signal from a stopped preview as the end of the new one. The current code ignores one that comes within 150 ms.
- **Fallback:** every kind of file passed the trial, so all are played directly. If a direct play shows no movement within 500 ms, switch that file to temporary files. That is today's `preview.js` through the same player: at most 30 seconds, and if the range is longer the playhead stops there and the status line says `Limited to 30 seconds for this file.`

### Pieces

| File | Change |
|---|---|
| `engine/extract.js` | Optional `startFrame` and `endFrame`, checked against the recording. Range in file name, bext time, sizes, the 4 GB check, and `frames` and `duration` in the result |
| `engine/overview.js` | A full, interruptible read for chosen channels |
| `engine/cli.js` | `split --from <time> --to <time>`, for testing without Live **(call)** |
| `waveleaf.node.js` | Range in the import plan, background silence check, direct or fallback playback |
| `waveleaf.logic.js` (new) | Plain functions with no Max calls: reading and writing times, which rows show, scroll limits, turning a drag into a range. The interface loads it with `include()`; the tests load it in Node **(call)** |
| `waveleaf.ui.js` | Drawing, mouse handling, the bottom row, scrolling |
| `tools/build-device.js` | The new player objects |
| `extension/` | The one-line silence change, and a rebuild because it bundles the engine |

Keep the state (range, ticks, scroll, playback) apart from the drawing, so the later window can show the same state.

The Info View text needs updating for the waveforms, All, and None, and adding for ▶, the times, Clear and the silent text.

### Order

1. The trial in Live.
2. Engine: range export, full silence check, command line.
3. Channel list: one column, scrolling, silent channels. Useful on its own.
4. Playback from the source file.
5. Range: dragging, times, ▶, import.
6. README, handoff document, screenshot.

## Checking it

**Automated**, alongside the present 23 tests, which must still pass:

- A range export equals the same frames cut from a whole export: 16-, 24- and 32-bit, float, mono and stereo.
- A one-frame range, a range at each end, and bad ranges being refused.
- bext time moved forward by the right amount, including past 32 bits. Whole-recording output unchanged.
- A range under 4 GB from a recording whose whole outputs would be too large.
- The full check finds a single short sound that the sampled read misses, and stops when cancelled. The size limit must be adjustable so the test file can be small.
- Times read and written correctly, and rows shown for 6, 8, 9, 16 and 32 channels with pairs and silent channels. The ring is off beside a hidden channel, and channels above 32 are never in the import plan.

**In Live**, asking the owner first:

- The sample recording: range by dragging and by typing, import at Start and at Playhead, with the Warp, start and length check passing.
- Made-up 16- and 32-channel files: scrolling, hiding, showing, All, None, the stereo ring beside a hidden channel.
- Playback of each supported kind of file, and the fallback.
- Screenshots reviewed before showing the owner.

The self-test file gains modes for a range import, a range preview and a many-channel file.

## Left to the builder

Message names between the scripts, exact pixel positions within the layout described, and how the background read is divided up.
