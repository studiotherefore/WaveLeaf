# WaveLeaf

Max for Live device that imports a multichannel (polyphonic) WAV into Ableton Live as separate, aligned Arrangement tracks.

## Install

Copy the whole `WaveLeaf` folder (not just the `.amxd`) somewhere permanent, for example `~/Music/Ableton/User Library/Presets/Audio Effects/Max Audio Effect/WaveLeaf/`. The device needs the files beside it.

Requires Live 12 Suite (or Standard with Max for Live). Built and tested on Live 12.4.17 with Max 9.1.5.

## Use

1. Drag `WaveLeaf.amxd` onto any track. Audio passes through it untouched.
2. Drop a WAV on the box at the left, or click **Browse**.
3. Each channel shows a small waveform and its peak level; channels with no signal are unticked for you. Untick any others you don't want. Click **Stereo** beside a channel to join it with the next one as a stereo track. Pairs named L/R in the recorder's metadata are joined automatically.
4. Click a channel's name to rename it, type, and press Return. The name is used for the track and the file.
5. Choose **Start** or **Playhead** for where the clips go, then **Import**.

WaveLeaf writes one WAV per track into a folder named `<recording> (WaveLeaf)` beside the source file, appends new audio tracks to the Set, places each clip, turns Warp off, and then checks every clip's start, length and Warp state. The status line reports the result. Use Live's *Collect All and Save* to pull the files into your project.

The source file is never modified, existing files are never overwritten, and sample bytes are copied unchanged.

## Extension version (Live 12 beta only)

`extension/waveleaf-0.1.0.ablx` does the same job as a Live Extension, with no device on a track. It needs the Live 12 Suite beta, 12.4.5 or newer; it has only been tested against a simulated host, not in Live.

1. Install the Live 12 beta, open Settings, go to Extensions, enable them and install the `.ablx`. Restart Live.
2. Right-click a track header and choose **Import multichannel WAV…**.
3. Pick the file, then tick channels, rename them and join stereo pairs in the dialog. Click **Import**.

Clips are placed at the start of the Arrangement with Warp off. Live copies the audio into the project; if it can't (for example the Set isn't saved), the split files are kept in `<recording> (WaveLeaf)` beside the source.

`node tools/build-extension.js` rebuilds the package. It talks to the extension host directly instead of using Ableton's SDK package, which is only available to beta-programme members.

## Supported files

WAV, Broadcast WAV and RF64; 8/16/24/32-bit PCM and 32-bit float; up to 32 channels shown. Track names come from iXML, or from `sTRK`/`zTRK` lines in the bext chunk (Sound Devices, Zoom).

## Command line

```bash
node WaveLeaf/engine/cli.js info recording.wav
```

```bash
node WaveLeaf/engine/cli.js split recording.wav --pairs 1-2 --channels 1,2,5
```

## Development

- `node --test test/engine.test.js test/extension.test.js` runs the tests (build the extension first).
- `node tools/build-device.js` regenerates `WaveLeaf/WaveLeaf.amxd` from code.
- Self-test in Live: create `WaveLeaf/waveleaf.autotest.txt` with a WAV path on line 1 and optionally `stereo`, `renamed`, `edit` or `manual` on line 2, then load the device. It imports on load. Delete the file afterwards.

## Known limits

- A single output larger than 4 GB is refused.
- Recordings the recorder split across several files are imported one file at a time.
- The device is unfrozen, so it must stay in its folder with its scripts.
