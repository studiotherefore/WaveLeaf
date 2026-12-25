<p align="center"><img src="assets/icon/WaveLeaf-512.png" width="128" height="128" alt="WaveLeaf icon: a leaf made of waveform bars"></p>

<h1 align="center">WaveLeaf</h1>

Import multichannel (poly) WAV files into Ableton Live as separate, aligned tracks. A Max for Live device and Live Extension for field-recorder files from Sound Devices MixPre, Zoom F-series and others.

The introduction, in a minute (turn the sound on):

https://github.com/user-attachments/assets/995e7366-48a0-4da4-8469-2b651f0795e0

![The WaveLeaf device in Ableton Live with a five-channel recording: a boom, two lavalier microphones and a stereo pair, each with its name, waveform and peak level, and a chosen range marked across them](assets/screenshots/device.jpg)

## Install

1. Download **`WaveLeaf-0.2.0.zip`** from the [latest release](https://github.com/studiotherefore/WaveLeaf/releases/latest) and unzip it.
2. Move the whole `WaveLeaf` folder into your User Library, for example into `Music/Ableton/User Library/Presets/Audio Effects/Max Audio Effect`. Keep its files together: the device needs the ones beside it.
3. In Live's browser, open **Max for Live**, find **WaveLeaf** and drag it onto a track.

To update, replace the folder with the new one.

Requires Live 12 Suite (or Standard with Max for Live). Built and tested on one machine: macOS on Apple Silicon, Live 12.4.17 with Max 9.1.5. It has not been run on Windows, on other Live versions, or on the Live 13 beta.

The device takes its colours from Live's theme, so it follows whichever theme you use. Hovering over any part of it shows a description in Live's Info View.

## Use

1. Drag WaveLeaf onto any track. Audio passes through it untouched.
2. Drop a WAV on the box at the left, or click **Browse**.
3. Click a channel's waveform to hear it from that point through the track the device is on. It plays straight from the recording, for as long as you like, and a stereo pair plays in stereo. The ▶ button plays every ticked channel together, and stops. Many loud channels are turned down while you listen, so that they don't distort.
4. To import only part of the recording, drag across any waveform. The range covers every channel. Drag its edges to change it, click its start or end time in the bottom row to type one (`47`, `1:02.5` or `1:02:18`), or click **Clear** to go back to the whole recording. With a range set, ▶ and clicks inside it play up to its end.
5. Each channel shows a small waveform and its peak level; channels that are silent throughout are unticked for you. With more than 8 channels they are also hidden: click **20 silent hidden** beside the file name to see them, and scroll the list with the mouse wheel or the bar at its right. In a large recording WaveLeaf first reads the quiet channels in full, and says so, before calling any of them silent. Untick any others you don't want. Click the ring at the left of a channel to join it with the next one as a stereo track; the pair then shows as one row with two interlocking rings. Click again to split it. Pairs named L/R in the recorder's metadata are joined automatically.
6. Click a channel's name to rename it, type, and press Return. The name is used for the track and the file. A pair keeps the name of its upper channel. A name too long for its column shows in full while you point at it.
7. Choose **Start** or **Playhead** for where the clips go, then **Import**.
8. Save the Set as usual: when you open it again, WaveLeaf opens the same recording, with your names, ticks, pairs and range. The Set holds only where the recording is, not its audio. If the file has moved, WaveLeaf says so and keeps your choices until you drop it in again. Undo and Redo in Live also go through your names, ticks, pairs and range.

### The window

For many channels or a long recording, click the round arrow before the file name, the same one Live has on Spectrum or EQ Eight. The recording opens in a larger window that stays in front of Live. It does everything the device does, and what you change in one shows in the other. Drag its lower right corner to resize it.

![The window with a 32-channel recording, zoomed in, with a range](assets/screenshots/window.jpg)

- **Zoom:** hold Cmd and scroll over the waveforms, or use **−**, **+** and **Fit**. Scroll sideways to move. The strip at the top is the whole recording: drag its frame to move, or the frame's sides to zoom. Close up, a range is set to a hundredth of a second.
- **S** lets you hear one track instead of all ticked ones. Cmd-click another S to add it, and click the only one again to end it. This does not change what is imported, and it ends when you close the window.
- **The time scale:** click it to move the playhead. ▶ starts there, and stopping goes back to where you started.

The space bar starts and stops Live as usual.

WaveLeaf writes one WAV per track into a folder named `<recording> (WaveLeaf)` beside the source file, appends new audio tracks to the Set, places each clip, turns Warp off, and then checks every clip's start, length and Warp state. The status line reports the result. Use Live's *Collect All and Save* to pull the files into your project.

A range keeps true timecode: its start time in the Broadcast WAV data is moved to where the range begins, and the range is added to the file names.

The source file is never modified, existing files are never overwritten, and sample bytes are copied unchanged.

## Extension version (Live 12 beta only)

`extension/waveleaf-0.2.0.ablx` does the same job as a Live Extension, with no device on a track. It needs the Live 12 Suite beta, 12.4.5 or newer; it has only been tested against a simulated host, not in Live.

1. Install the Live 12 beta, open Settings, go to Extensions, enable them and install the `.ablx`. Restart Live.
2. Right-click a track header and choose **Import multichannel WAV…**.
3. Pick the file, then tick channels, rename them and join stereo pairs in the dialog. Click **Import**.

Clips are placed at the start of the Arrangement with Warp off. Live copies the audio into the project; if it can't (for example the Set isn't saved), the split files are kept in `<recording> (WaveLeaf)` beside the source.

`node tools/build-extension.js` rebuilds the package. It talks to the extension host directly instead of using Ableton's SDK package, which is only available to beta-programme members.

## Supported files

WAV, Broadcast WAV and RF64; 8/16/24/32-bit PCM and 32-bit float; the first 32 channels can be imported. Track names come from iXML, or from `sTRK`/`zTRK` lines in the bext chunk (Sound Devices, Zoom).

## Command line

```bash
node WaveLeaf/engine/cli.js info recording.wav
```

```bash
node WaveLeaf/engine/cli.js split recording.wav --pairs 1-2 --channels 1,2,5
```

```bash
node WaveLeaf/engine/cli.js split recording.wav --from 0:18 --to 0:47
```

## Development

- `node --test test/*.test.js` runs the tests (build the extension first).
- `node tools/build-device.js` regenerates `WaveLeaf/WaveLeaf.amxd` from code.
- `node tools/build-release.js` packs the download into `release/`. The version comes from `extension/manifest.json`.
- Self-test in Live: create `WaveLeaf/waveleaf.autotest.txt` with a WAV path on line 1 and a mode on line 2, then load the device. Modes: none (import everything), `manual` (load only), `paired`, `edit`, `stereo`, `renamed`, `select` (load and choose a range), `window` (load and open the window), `range` (import 0:18 to 0:47), `preview` and `rangepreview`. The last two play audio. Delete the file afterwards.
- `video/` holds the introduction video, which is drawn from code: see [video/README.md](video/README.md).
- `docs/HANDOFF.md` describes the architecture, what is verified, and what is next.

## Icon

`assets/icon/` holds the icon: `WaveLeaf.svg` (master, generated by `node tools/build-icon.js`), PNGs at 512 and 1024, and `WaveLeaf.icns` for macOS. To re-export after changing the SVG, render it to a 1024 px PNG with a transparent background (headless Chrome with `--default-background-color=00000000` does this), scale it into `WaveLeaf.iconset` with `sips`, and run `iconutil -c icns assets/icon/WaveLeaf.iconset`.

## Status

Working and checked in Live 12.4.17: loading a file by drag and drop, waveforms and peak levels, unticking and hiding silent channels, scrolling through 16 and 32 channels, stereo pairing, renaming, listening straight from the recording, to one channel or to all ticked ones together, also from a second disk, choosing a range by dragging and by typing, importing at the start and at the playhead, the Warp/alignment check, and following Live's theme. An imported range was identical, byte for byte, to a cut made with ffmpeg. The 16- and 32-channel recordings were made up for the test.

Not yet checked in Live: the window by hand and on a second screen (opening, zoom, listening, a range, S, renaming, Undo and the import were run by script), track names from a real recorder file (only synthetic files have been tested), themes other than the one it was built under, and the Info View text.

The Live Extension has never run inside Live. See [docs/HANDOFF.md](docs/HANDOFF.md) for the full development state.

## Known limits

- The extension dialog uses Live 12's default dark colours and does not follow a custom theme.
- Previews and ranges are in the device only, not the extension.
- A recording that Live's player cannot open is previewed from a temporary file, 30 seconds at a time. The same happens for one click if the recording is slow to start, for example on a disk that was asleep.
- In recordings over 256 MB the extension marks very low channels as quiet and leaves them ticked; it does not read them in full as the device does.
- Imported files are saved beside the recording. If that is on a card, the Set uses them from there, so use *Collect All and Save* before you eject the card.
- Only the first 32 channels are listed and imported.
- A single output larger than 4 GB is refused.
- Recordings the recorder split across several files are imported one file at a time.
- The device is unfrozen, so it must stay in its folder with its scripts.

## License

MIT. See [LICENSE](LICENSE).
