# Range Import and Many Channels Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status:** carried out in full on 2026-12-21; the boxes below were not ticked. Kept as a record.

**Goal:** Let the WaveLeaf device import a dragged time range, preview it from the source file, and handle up to 32 channels in one scrolling list with silent channels hidden.

**Architecture:** The Node engine gains range export and a full silence check. Decisions that need no Max calls (times, rows, ranges, import plan) move to a new plain-ES5 file shared by the interface and the tests. The interface script keeps drawing, mouse handling and the Live import; the patch swaps its small preview player for a 32-channel one with a channel matrix.

**Tech Stack:** Node (built-ins only, `node:test`), Max 9 `jsui` (ES5, `mgraphics`), Node for Max, MSP `sfplay~` and `matrix~`.

**Spec:** [docs/superpowers/specs/2026-12-21-ranges-and-many-channels-design.md](../specs/2026-12-21-ranges-and-many-channels-design.md). Read it with this plan. The mockup beside it shows the look; the spec wins where they differ.

## Global Constraints

- Ask the owner before loading a device into Live or playing audio. Every time, not once.
- Ask the owner before committing and before pushing. Commit steps below apply only once they have agreed. Work on a branch named `ranges-and-channels`, never on `main`.
- `git push` runs outside the command sandbox, with the command in `docs/HANDOFF.md`.
- `waveleaf.ui.js` and `waveleaf.logic.js` are ES5: no `let`, `const`, arrow functions or template strings.
- Never edit `WaveLeaf.amxd` or the `.ablx` by hand; run `node tools/build-device.js` and `node tools/build-extension.js`.
- No dependencies beyond Node's built-ins. The source recording is never written to. Existing files are never overwritten.
- Silent means a peak below `0.0001` (-80 dBFS) over the whole recording.
- Green is for audio only; orange only for a switched-on state and the range edges.
- Device size stays 664 × 169. Rows are 13 px, 8 visible.
- All tests: `node --test test/*.test.js`. The 23 present tests must pass after every task.

## Review Focus

- **A second file is loaded while the first is still being checked or previewed:** nothing from the first file may appear on, untick or play over the second. (Tasks 5 and 6)
- **The recording's length is not a whole number of tenths of a second:** a range dragged to the end includes the last frame, and reopening and accepting the end time changes nothing. (Task 4)
- **The source file is moved or its drive ejected after loading:** Play and Import say the file can't be opened; the device stays usable. (Task 6)
- **The recording is shorter than 0.1 s:** dragging gives the whole recording, never an empty or negative range. (Task 4)
- **The source path has spaces, accents or an external drive in it:** direct playback opens it. (Tasks 1 and 6)

---

### Task 1: Trial in Live

The later tasks depend on these answers. The trial device is throwaway and makes **no sound**: nothing is connected to `plugout~`.

**Files:**
- Create in the session's scratch folder, not the repository: a trial device, its scripts, and test recordings
- Modify: the spec's trial table (add a "Result" column)

**Interfaces:**
- Produces: for each file kind, `direct`, `raw` or `temp`; the argument order of `onwheel`; whether `ondrag` reports the button release; whether `setcursor` works; whether `seek` stops at its end and sends the end bang.

- [ ] **Step 1: Make the test recordings.** Channel *n* holds the constant value `n / 64`, except that frame values step by a further `1 / 1024` in the second half, so a reading shows both the channel and which half is playing. Kinds: 6-channel 24-bit at 48 kHz and at 96 kHz, 32-channel 24-bit, 6-channel 32-bit float, RF64 small, and RF64 of 5 GB written as a sparse file with real values only in its last second. Put one in a folder named `Prüf Ordner`.
- [ ] **Step 2: Build the trial device.** `sfplay~ 32 0 1` into `matrix~ 32 2 0.`, read by `snapshot~`, with a small `jsui` that logs the arguments of `onwheel`, `ondrag` and the effect of `setcursor`. A script plays each file with `open` then `seek <start ms> <end ms>`, and RF64 also with `openraw`, `offset`, `samptype int24`, `srate`, `srcchans`. It writes the channel value read, the position read, when the end bang arrived, and any wheel or drag arguments to `trial-results.json`.
- [ ] **Step 3: Ask the owner** to open an empty Set, and for permission to load the trial device. Wait for a yes.
- [ ] **Step 4: Run it**, and ask the owner to scroll over the device, drag across it once, and click once without moving.
- [ ] **Step 5: Record the results** in the spec's table. If `ondrag` doesn't report the release, tell the owner before continuing: previews would have to start on press, which changes an approved behaviour.
- [ ] **Step 6: Ask the owner to delete the trial device from the Set.**

---

### Task 2: Export a range

**Files:**
- Modify: `WaveLeaf/engine/extract.js`, `WaveLeaf/engine/cli.js`
- Test: `test/engine.test.js`

**Interfaces:**
- Produces: `extract(filePath, options)` accepts `options.startFrame` and `options.endFrame` (integers, end not included; default `0` and `info.frames`). The result's `frames` and `duration` describe the range, and it gains `startFrame`.
- Produces: `rangeLabel(startFrame, endFrame, sampleRate) -> string`, exported.

- [ ] **Step 1: Write the failing tests**

```js
test('a range export equals the same frames cut from a whole export', async () => {
  for (const spec of [{ channels: 4, bits: 16, frames: 1000 }, { channels: 4, bits: 24, frames: 1000 }, { channels: 4, bits: 32, float: true, frames: 1000 }]) {
    const { file, pcm } = writeWav(spec);
    const bps = spec.bits / 8;
    for (const [startFrame, endFrame] of [[200, 700], [0, 1], [999, 1000]]) {
      const r = await extract(file, { channels: [1, 3, 4], pairs: [[3, 4]], startFrame, endFrame });
      assert.strictEqual(r.frames, endFrame - startFrame);
      assert.strictEqual(r.startFrame, startFrame);
      assert.strictEqual(r.duration, (endFrame - startFrame) / 48000);
      assert.ok(dataOf(r.outputs[0].path).data.equals(channelBytes(pcm, spec, [1]).subarray(startFrame * bps, endFrame * bps)));
      assert.ok(dataOf(r.outputs[1].path).data.equals(channelBytes(pcm, spec, [3, 4]).subarray(startFrame * bps * 2, endFrame * bps * 2)));
    }
  }
});

test('bad ranges are refused', async () => {
  const { file } = writeWav({ channels: 2, bits: 16, frames: 100 });
  for (const [startFrame, endFrame] of [[50, 50], [60, 50], [-1, 50], [0, 101], [0.5, 50]]) {
    await assert.rejects(extract(file, { startFrame, endFrame }), /range/i);
  }
});

test('a range moves the bext time reference and leaves the rest of bext alone', async () => {
  const at = (low, high) => { const b = bextChunk(''); b.writeUInt32LE(low, 8 + 338); b.writeUInt32LE(high, 8 + 342); return b; };
  const spec = { channels: 1, bits: 16, frames: 1000 };
  const { file } = writeWav(spec, { before: [at(0xfffffff0, 1)] });
  const src = inspect(file).bextRaw;
  const cut = inspect((await extract(file, { startFrame: 100, endFrame: 200 })).outputs[0].path).bextRaw;
  assert.strictEqual(cut.readUInt32LE(338), 84);
  assert.strictEqual(cut.readUInt32LE(342), 2);
  assert.ok(cut.subarray(0, 338).equals(src.subarray(0, 338)) && cut.subarray(346).equals(src.subarray(346)));
  const whole = inspect((await extract(file, {})).outputs[0].path).bextRaw;
  assert.ok(whole.equals(src));
});

test('range file names', async () => {
  assert.strictEqual(rangeLabel(864000, 2256000, 48000), '0m18.0s-0m47.0s');
  assert.strictEqual(rangeLabel(876000, 2256000, 48000), '0m18.25s-0m47.0s');
  assert.strictEqual(rangeLabel(179424000, 180816000, 48000), '1h02m18.0s-1h02m47.0s');
  const { file } = writeWav({ channels: 2, bits: 16, rate: 1000, frames: 60000 }, { name: 'named.wav' });
  const r = await extract(file, { pairs: 'none', names: { 2: 'Boom' }, startFrame: 18000, endFrame: 47000 });
  assert.strictEqual(path.basename(r.outputs[1].path), 'named_2_Boom_0m18.0s-0m47.0s.wav');
  assert.strictEqual(r.outputs[1].name, 'Boom');
  const w = await extract(file, { pairs: 'none', names: { 2: 'Boom' }, startFrame: 0, endFrame: 60000 });
  assert.strictEqual(path.basename(w.outputs[1].path), 'named_2_Boom.wav');
});

test('the 4 GB limit applies to the range, not the recording', async () => {
  // a sparse RF64 file: 1 channel, 32-bit, 1.2 billion frames
  // extract(file) rejects with /4 GB/; startFrame 1_100_000_000 for 1000 frames succeeds with 4000 data bytes
});

test('command line split with --from and --to', () => {
  // run cli.js split <file> --from 0:18 --to 47 --pairs none on the 60 s fixture above:
  // exit code 0, every output has 29000 frames; --from 50 --to 47 exits 1 and prints a message containing "range"
});
```

Write the last two bodies from their comments; the comments fix the values.

- [ ] **Step 2: Run them and see them fail**

Run: `node --test test/engine.test.js`
Expected: the 6 new tests fail; the others pass.

- [ ] **Step 3: Implement.** Refuse a bad range with a `WavError` starting `The range`. Compute sizes, the 4 GB check, progress and header from the range. Patch a *copy* of `info.bextRaw`: `TimeReference` is the 64-bit little-endian value at byte 338. Append `_` + `rangeLabel(...)` to the file name only when the range isn't the whole recording. Label seconds have 1 to 3 decimals; hours and two-digit minutes appear from one hour.
- [ ] **Step 4: Add `--from` and `--to` to `cli.js`**, accepting `47`, `m:ss.s` and `h:mm:ss.s`, turned into frames with `Math.round(seconds * sampleRate)`. Update its usage text. (Task 4 makes `parseTime`; use a small local parser until then and replace it there.)
- [ ] **Step 5: Run all tests.** Expected: PASS, 29 tests.
- [ ] **Step 6: Commit** — `Export a time range from a recording`

---

### Task 3: A silence check that reads everything

**Files:**
- Modify: `WaveLeaf/engine/overview.js`, `extension/src/dialog.js`
- Test: `test/engine.test.js`, `test/extension.test.js`

**Interfaces:**
- Produces: `overview(infoOrPath, bins, options)` with `options.fullScanLimit` in bytes (default 256 MB). Return value unchanged.
- Produces: `scanChannels(info, channels, options) -> Promise<{ peaks: { [channel]: Float32Array }, max: { [channel]: number } } | null>`. `channels` are 1-based. `options`: `bins` (default 96), `signal: { cancelled }`. Resolves to `null` when cancelled.
- Produces: `SILENT = 0.0001`, exported.

- [ ] **Step 1: Write the failing tests**

```js
test('the full check finds a short sound that the sampled read misses', async () => {
  // 2 channels, 16-bit, 960000 frames of zeros, except channel 2 at frame 9000 = 16384 (-6 dBFS)
  const sampled = overview(file, 96, { fullScanLimit: 1000 });
  assert.strictEqual(sampled.approximate, true);
  assert.strictEqual(sampled.max[1], 0);
  const r = await scanChannels(inspect(file), [1, 2], { bins: 96 });
  assert.strictEqual(r.max[1], 0);
  assert.strictEqual(r.max[2], 0.5);
  assert.strictEqual(r.peaks[2][0], 0.5);   // frame 9000 is in the first of 96 bins of 10000 frames
  assert.strictEqual(r.peaks[2][1], 0);
});

test('the full check lets other work run and stops when cancelled', async () => {
  // on a file of at least 3 read blocks: a setImmediate callback queued before the call sets signal.cancelled = true
  assert.strictEqual(await scanChannels(inspect(file), [1], { signal }), null);
});
```

In `test/extension.test.js`: `chooserHtml` with levels marked `approximate: true` and a zero peak produces no channel marked silent; with `approximate: false` it still does.

- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.** Share the sample reading between `overview` and `scanChannels` instead of copying it. `scanChannels` awaits `setImmediate` after each read block, as `extract` does. In `chooserHtml`, `silent` also requires `!levels.approximate`.
- [ ] **Step 4: Run `node tools/build-extension.js`, then all tests.** Expected: PASS.
- [ ] **Step 5: Commit** — `Check quiet channels in full before calling them silent`

---

### Task 4: Shared logic

**Files:**
- Create: `WaveLeaf/waveleaf.logic.js`, `test/logic.test.js`
- Modify: `WaveLeaf/engine/cli.js` (use `parseTime`)

**Interfaces:** ES5 functions at top level, with `if (typeof module !== 'undefined') module.exports = { ... }` at the end so `include()` and `require()` both work. Times are seconds. A range is `{ start, end }` or `null`. Channels are 1-based. `list` below means `{ count, pairs, sel, silent, showSilent }`: channels listed (at most 32), `pairs[left] = right`, `sel[ch - 1]` ticked, `silent[ch] = true`, whether silent rows are shown.

| Function | Returns |
|---|---|
| `formatTime(seconds, long)` | `m:ss.s`, or `h:mm:ss.s` when `long`; 1 to 3 decimals |
| `parseTime(text)` | seconds, or `null` |
| `timeAt(x, waveX, waveW, duration)` | seconds, snapped |
| `makeRange(a, b, duration)` | a valid range, in either order |
| `setEdge(range, which, seconds, duration)` | the new range, or `null` if refused; `which` is `'start'` or `'end'` |
| `edgeAt(x, range, waveX, waveW, duration)` | `'start'`, `'end'` or `''` |
| `playSpan(range, at, duration)` | `{ start, end }` to play from a click at `at` |
| `buildRows(list)` | `{ rows: [channel], hideable: number }` |
| `canPair(ch, list)` | whether the ring at `ch` works |
| `toUntick(list, touched)` | channels a finished silence check should untick; `touched[ch] = true` were set by hand |
| `importPlan(list)` | `{ channels: [], pairs: [{ left, right }] }` |
| `clampScroll(top, rowCount)` | first visible row, for 8 visible rows |

- [ ] **Step 1: Write the failing tests** with these cases:

```js
eq(formatTime(18, false), '0:18.0');   eq(formatTime(18.25, false), '0:18.25');
eq(formatTime(59.9996, false), '1:00.0'); eq(formatTime(3738, true), '1:02:18.0'); eq(formatTime(5, true), '0:00:05.0');
eq(parseTime('47'), 47); eq(parseTime(' 0:05.5 '), 5.5); eq(parseTime('1:02:18'), 3738);
for (const t of ['', 'abc', '-1', '0:75', '1.2345', '1:2:3:4']) eq(parseTime(t), null);

eq(timeAt(306 + 145, 306, 290, 75), 37.5);
eq(timeAt(308, 306, 290, 75), 0);                    // within 3 px of the start
eq(timeAt(594, 306, 290, 75.33333), 75.33333);       // within 3 px of the end: exact length
eq(timeAt(100, 306, 290, 75), 0); eq(timeAt(900, 306, 290, 75), 75);

same(makeRange(47, 18, 75), { start: 18, end: 47 });
same(makeRange(10, 10.02, 75), { start: 10, end: 10.1 });
same(makeRange(75, 75, 75), { start: 74.9, end: 75 });
same(makeRange(0, 0.05, 0.05), { start: 0, end: 0.05 }); // recording shorter than 0.1 s

const r = { start: 18, end: 47 };
same(setEdge(r, 'start', 5.5, 75), { start: 5.5, end: 47 });
eq(setEdge(r, 'start', 50, 75), null); eq(setEdge(r, 'end', 80, 75), null); eq(setEdge(r, 'end', 18.05, 75), null);
// shown as 1:15.334, typed back unchanged: still the exact end
same(setEdge({ start: 1, end: 75.3336 }, 'end', 75.334, 75.3336), { start: 1, end: 75.3336 });

// range 18-47 of 75 s: edges at x = 375.6 and 487.7
eq(edgeAt(379, r, 306, 290, 75), 'start'); eq(edgeAt(484, r, 306, 290, 75), 'end'); eq(edgeAt(430, r, 306, 290, 75), ''); eq(edgeAt(379, null, 306, 290, 75), '');
same(playSpan(r, 20, 75), { start: 20, end: 47 }); same(playSpan(r, 18, 75), { start: 18, end: 47 });
same(playSpan(r, 47, 75), { start: 47, end: 75 }); same(playSpan(null, 20, 75), { start: 20, end: 75 });
```

  Rows, each as its own test:
  - 8 channels, 7 and 8 silent and unticked: all 8 rows, `hideable` 0.
  - 9 channels, 7 and 8 silent and unticked: rows without 7 and 8, `hideable` 2. With `showSilent`: 9 rows, `hideable` 2.
  - A ticked silent channel stays. An unticked channel with sound stays.
  - Pair 1·2 with only 1 silent, unticked: stays. Both silent, unticked: hidden, counted once.
  - 32 channels with 20 silent: 12 rows.
  - `canPair`: true for a channel whose next number is visible and free; false when the next is hidden, is already the left of a pair, or doesn't exist; true for an existing pair's left channel.
  - `toUntick`: silent channels, minus touched ones; a pair only when both sides are silent (then both); an empty list when every channel is silent.
  - `importPlan`: right halves follow their left channel; nothing above `count` appears even when `sel` is longer than `count`.
  - `clampScroll(5, 12)` is 4, `clampScroll(-1, 12)` is 0, `clampScroll(3, 6)` is 0.

- [ ] **Step 2: Run and see them fail.** Run: `node --test test/logic.test.js`
- [ ] **Step 3: Implement.** Dragged times snap to 0.1 s. Shortest range 0.1 s, or the whole recording if shorter. Edge distance is 4 px or less, nearest edge first. A typed end within 0.001 s of the recording's length means the exact length.
- [ ] **Step 4: Run all tests.** Expected: PASS.
- [ ] **Step 5: Commit** — `Add shared logic for times, ranges and channel rows`

---

### Task 5: One scrolling channel list

**Files:**
- Modify: `WaveLeaf/waveleaf.ui.js`, `WaveLeaf/waveleaf.node.js`
- Create: `test/ui-harness.js`, `test/ui.test.js`

**Interfaces:**
- Consumes: `buildRows`, `canPair`, `toUntick`, `importPlan`, `clampScroll` (Task 4); `scanChannels`, `SILENT` (Task 3).
- Produces, bridge to interface: `wl_waves_done <n>`, where `n` is the number of quiet channels still being checked (0: the levels are final). When a check ends, a new `wl_wave` for each checked channel that has sound, then `wl_checked <channel> ...` with the confirmed silent ones.
- Produces, in `st`: `silent` (channel to true), `touched` (channel to true, replacing the single flag), `checking` (count), `showSilent`, `top` (first visible row).
- Produces: `createUi() -> { ctx, sent, send(name, ...args), hit(id), click(x, y), drag(points) }`. It runs `waveleaf.ui.js` in Node's `vm` with stand-ins for `mgraphics`, `Task`, `LiveAPI`, `box`, `max`, `outlet` and `include`. `sent` lists outlet calls as `[outlet, ...args]`; `hit(id)` returns a hit area's centre or `null`; `drag` calls `onclick` at the first point, then `ondrag` for the rest, with button 0 on the last.

- [ ] **Step 1: Write the harness and failing tests**
  - 32 channels, 20 silent, `wl_waves_done 0`: 12 rows, `Import 12 tracks`, text `20 silent hidden`. Clicking it gives 32 rows and `Hide 20 silent`; clicking again hides them.
  - 6 channels, 2 silent: 6 rows, 2 unticked, no such text.
  - `wl_waves_done 20`: all 32 stay ticked and listed, text `Checking 20 quiet channels`. After `wl_checked` with 19 of them, 13 are ticked and 19 hidden. A channel unticked and ticked by hand during the check stays ticked.
  - Importing during a check sends every ticked channel.
  - A new `wl_info` during a check clears `checking`, `silent`, `showSilent` and `top`.
  - **All** with 20 hidden imports 12 channels; after showing them, 32.
  - 40 channels: 32 listed, status `This file has 40 channels. Only the first 32 can be imported.`, and None, then ticking channel 1, then Import sends a plan with `channels: [1]`.
  - The ring beside a hidden channel has no hit area; it has one after showing silent channels.
  - Wheel down over the list moves `top` by whole rows and stops at the last; dragging the scrollbar does too; scrolling while a name is being edited commits it.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement the interface.** One column. `include('waveleaf.logic.js')` at the top. Waveforms 290 px wide from x = 306, levels right-aligned at 646, a 4 px scrollbar at x = 651 shown only when there are more than 8 rows. The silent text follows the file name, dim, underlined in the faint colour; shorten the file name so both fit before the file details. Remove the two- and four-column code and the narrow level bar. Use `onwheel` with the argument order from Task 1. Send `importPlan(...)` in `startExtract`.
- [ ] **Step 4: Implement the bridge.** Count file loads; every step of a check compares its load number with the current one and stops without sending anything if they differ. Cancel the running check when a file loads. If a check fails to read, send `wl_checked` with no channels.
- [ ] **Step 5: Run all tests.** Expected: PASS.
- [ ] **Step 6: Look at it.** Draw the real script in a browser page, with the harness's `mgraphics` stand-in painting on a canvas (scratch folder, not the repository). Compare with mockup 2 at 6, 9, 16 and 32 channels, with the dark fallback colours and a light set. Fix what looks wrong, then show the owner a screenshot.
- [ ] **Step 7: Commit** — `Show every channel in one scrolling list and hide silent ones`

---

### Task 6: Play from the source file

**Files:**
- Create: `WaveLeaf/engine/playback.js`
- Modify: `WaveLeaf/engine/preview.js`, `WaveLeaf/waveleaf.node.js`, `WaveLeaf/waveleaf.ui.js`, `tools/build-device.js`, `WaveLeaf/WaveLeaf.amxd` (generated)
- Test: `test/engine.test.js`, `test/ui.test.js`

**Interfaces:**
- Consumes: `playSpan` (Task 4); trial results (Task 1).
- Produces: `playbackMode(info) -> 'direct' | 'raw' | 'temp'`, from a table of the trial's results.
- Produces: `wl_info` gains `playback`, `maxPath`, and for `raw` also `dataOffset`.
- Produces: `preview` handler takes `left right startSeconds endSeconds`; `preview()` accepts `startFrame` and `frames` in place of a fraction. Still at most 30 seconds.
- Produces: `playFrom(ch, at)` and `playRange()` in the interface. `st.play` is `{ ch, start, end, at, temp }`; `st.last` is the last channel listened to.
- Produces: a fourth interface outlet carrying `matrix <in> <out> <gain> 10` and `snap <ms>`; the position comes back as `wl_playpos <ms>`.

- [ ] **Step 1: Write the failing tests**
  - `playbackMode` for each kind in the trial, including RF64.
  - `preview()` from frame 12000 for 12000 frames gives exactly those frames.
  - Interface, 75 s file, `direct`: loading sends `open <path>` once. A click on channel 3 at 37.5 s sends `seek 37500 75000` and matrix gains putting input 2 on both outputs. A pair 1·2 sends input 0 left and input 1 right. Starting another channel first sets the earlier inputs to 0.
  - `wl_playpos` moves the playhead; one outside `start`..`end` is ignored. An end signal within 150 ms of a new play is ignored; a later one ends it.
  - ▶ with nothing listened to plays the first ticked channel in the list from 0, or the first channel when none is ticked; ▶ while playing sends `0`.
  - Clicking the playing channel stops. A new `wl_info`, Import, and changing the playing channel's pairing stop it.
  - `temp` mode sends `preview` to the bridge, and shows `Limited to 30 seconds for this file.` when the span is longer than 30 s.
  - No position within 500 ms of a direct play: the same play is retried in `temp` mode, and the file stays in that mode.
  - Bridge `preview` for a missing source replies `wl_error` naming the file, and the interface returns to idle.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Change the patch** in `tools/build-device.js`: `sfplay~ 32 0 1` (34 outlets: 32 channels, position, end bang) into `matrix~ 32 2 0.`, whose two outputs go to `plugout~`. Position through `snapshot~` and `prepend wl_playpos` to the interface. The fourth interface outlet goes through `route matrix snap` to `matrix~` and `snapshot~`. Run it.
- [ ] **Step 4: Implement the bridge and interface.** Set `snap 40` while playing and `snap 0` otherwise. In `temp` mode the position is offset by the span's start, and the matrix uses inputs 0 and 1. Draw the ▶ button at x = 332, 18 px wide: orange with a square while playing.
- [ ] **Step 5: Run all tests.** Expected: PASS.
- [ ] **Step 6: Ask the owner, then check in Live** in an empty Set: a click on the sample recording, a stereo pair, switching channels without a click in the sound, ▶, and one file per `temp` kind.
- [ ] **Step 7: Commit** — `Play previews straight from the recording`

---

### Task 7: Choose and import a range

**Files:**
- Modify: `WaveLeaf/waveleaf.ui.js`, `WaveLeaf/waveleaf.node.js`
- Test: `test/ui.test.js`

**Interfaces:**
- Consumes: Tasks 2, 4, 5 and 6.
- Produces: `st.range`. The import plan sent to the bridge gains `range: { start, end }` in seconds when one is set; the bridge turns it into frames with `Math.round(seconds * sampleRate)`, no further than the last frame. `wl_done`'s `duration` is the range's, which is what `stepVerify` compares with.

- [ ] **Step 1: Write the failing tests** (75 s file; waveform from x = 306, 290 px wide)
  - Press at 18 s and drag to 47 s: `st.range` is `{ 18, 47 }` and nothing plays. Moving 3 px and releasing plays instead and leaves the range alone. Dragging right to left gives the same range.
  - Dragging from within 4 px of an edge moves that edge; past the other edge, they swap. Dragging elsewhere replaces the range.
  - With the range set, a click at 20 s plays 20 to 47; at 60 s, 60 to 75; ▶ plays 18 to 47.
  - Moving the end from 47 to 40 while playing at 30 s sends a new `seek` from the current position to 40000; moving it to 25 stops.
  - Clicking the start time and entering `0:05.5` gives `{ 5.5, 47 }`; `abc`, `50` and `9:00` leave the range as it was. The name editor still works afterwards.
  - Clear removes the range; so does loading a file. With no range the hint reads `Click to listen. Drag to choose a range.`
  - Import sends `range: { start: 18, end: 47 }`; with no range the plan has no `range`.
  - After an import the result replaces the times; the next click anywhere brings them back.
  - While splitting or importing, dragging and the time fields do nothing.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.** Bottom row from x = 357: start, `–`, end, length, `Clear`; drop the length when they don't fit before x = 548. The `wlname` text box also edits times, with `st.editing` saying what is being edited. Tint white at 6% over the visible rows, 1 px orange lines at the edges, waveforms grey outside the range. Cursor or brighter edge on hover, as Task 1 decided.
- [ ] **Step 4: Update the Info View text** for waveforms, All and None, and add it for ▶, the times, Clear and the silent text.
- [ ] **Step 5: Run all tests.** Expected: PASS.
- [ ] **Step 6: Look at it** in the browser page from Task 5, at 6 and 32 channels, and show the owner a screenshot.
- [ ] **Step 7: Commit** — `Import a range dragged across the waveforms`

---

### Task 8: Check in Live and update the documents

**Files:**
- Modify: `WaveLeaf/waveleaf.node.js`, `WaveLeaf/waveleaf.ui.js` (self-test modes), `README.md`, `docs/HANDOFF.md`, `assets/screenshots/device.jpg`

- [ ] **Step 1: Add self-test modes** `range` (18 to 47 s, then import), `rangepreview` (the same range, then ▶) and `many` (load only, for a 32-channel file).
- [ ] **Step 2: Ask the owner, then run in an empty Set:** the sample with a range dragged by hand and one typed, imported at Start and at Playhead, with the Warp, start and length check passing. Then made-up 16- and 32-channel files over 256 MB: checking, hiding, showing, scrolling by wheel and by scrollbar, All, None, the ring beside a hidden channel.
- [ ] **Step 3: Compare one imported range** with an independent cut of the sample by `ffmpeg`, byte for byte.
- [ ] **Step 4: Take the README screenshot** with a range set, and review it before showing the owner.
- [ ] **Step 5: Update README and handoff:** use, command line, known limits (30 seconds for `temp` files, 32 channels), what is and isn't verified, self-test modes, the new files, and the larger window as next.
- [ ] **Step 6: Run all tests and both build scripts;** `git status` shows no generated file changed afterwards.
- [ ] **Step 7: Commit** — `Document range import and the scrolling channel list`. Then ask the owner about merging and pushing.
