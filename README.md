# POLY

Max for Live device that imports a multichannel (polyphonic) WAV into Ableton Live as separate, aligned Arrangement tracks.

## Install

Copy the whole `POLY` folder (not just the `.amxd`) somewhere permanent, for example `~/Music/Ableton/User Library/Presets/Audio Effects/Max Audio Effect/POLY/`. The device needs the files beside it.

Requires Live 12 Suite (or Standard with Max for Live). Built and tested on Live 12.4.17 with Max 9.1.5.

## Use

1. Drag `POLY.amxd` onto any track. Audio passes through it untouched.
2. Drop a WAV on the box at the left, or click **Browse**.
3. Untick channels you don't want. Click **ST** beside a channel to join it with the next one as a stereo track. Pairs named L/R in the recorder's metadata are joined automatically.
4. Click a channel's name to rename it, type, and press Return. The name is used for the track and the file.
5. Choose **At 1.1.1** or **At playhead**, then **Import**.

POLY writes one WAV per track into a folder named `<recording> (POLY)` beside the source file, appends new audio tracks to the Set, places each clip, turns Warp off, and then checks every clip's start, length and Warp state. The status line reports the result. Use Live's *Collect All and Save* to pull the files into your project.

The source file is never modified, existing files are never overwritten, and sample bytes are copied unchanged.

## Supported files

WAV, Broadcast WAV and RF64; 8/16/24/32-bit PCM and 32-bit float; up to 32 channels shown. Track names come from iXML, or from `sTRK`/`zTRK` lines in the bext chunk (Sound Devices, Zoom).

## Command line

```bash
node POLY/engine/cli.js info recording.wav
```

```bash
node POLY/engine/cli.js split recording.wav --pairs 1-2 --channels 1,2,5
```

## Development

- `node --test test/engine.test.js` runs the engine tests.
- `node tools/build-device.js` regenerates `POLY/POLY.amxd` from code.
- Self-test in Live: create `POLY/poly.autotest.txt` with a WAV path on line 1 and optionally `stereo`, `renamed`, `edit` or `manual` on line 2, then load the device. It imports on load. Delete the file afterwards.

## Known limits

- A single output larger than 4 GB is refused.
- Recordings the recorder split across several files are imported one file at a time.
- The device is unfrozen, so it must stay in its folder with its scripts.
