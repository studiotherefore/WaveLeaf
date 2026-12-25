'use strict';
// Levels fine enough to zoom into, and what the window draws of them. Read-only.
const fs = require('fs');
const { peakOf } = require('./overview');

const BLOCK_BYTES = 4 * 1024 * 1024;
const RANGE_DB = 48; // from the bottom to the top of a waveform

// Reads every sample of every channel, letting other work run in between.
// signal: { cancelled, resting }. While `resting` holds a promise, the file is closed and
// nothing is read. Resolves to { perSecond, levels: { [channel]: Float32Array } }, or to
// null if cancelled.
async function readLevels(info, { perSecond, signal = {}, blockBytes = BLOCK_BYTES }) {
  const f = info.format;
  const bins = Math.max(1, Math.min(info.frames, Math.ceil(info.duration * perSecond)));
  const binFrames = info.frames / bins;
  const levels = {};
  for (let c = 1; c <= f.channels; c++) levels[c] = new Float32Array(bins);
  const buf = Buffer.allocUnsafe(Math.max(1, Math.floor(blockBytes / f.blockAlign)) * f.blockAlign);
  let fd = null;
  try {
    for (let at = 0, bin = 0; at < info.frames; ) {
      if (signal.cancelled) return null;
      if (signal.resting) {
        if (fd !== null) fs.closeSync(fd);
        fd = null;
        await signal.resting;
        continue;
      }
      if (fd === null) fd = fs.openSync(info.path, 'r');
      const frames = Math.floor(fs.readSync(fd, buf, 0, buf.length, info.data.offset + at * f.blockAlign) / f.blockAlign);
      const end = Math.min(info.frames, at + frames);
      if (end === at) break; // the file has become shorter
      for (let from = at; from < end; ) {
        const binEnd = Math.floor((bin + 1) * binFrames);
        const to = Math.min(end, bin === bins - 1 ? info.frames : binEnd);
        const part = buf.subarray((from - at) * f.blockAlign);
        for (let c = 1; c <= f.channels; c++) levels[c][bin] = peakOf(part, to - from, (c - 1) * f.bytesPerSample, f, levels[c][bin]);
        from = to;
        if (to === binEnd && bin < bins - 1) bin++;
      }
      at = end;
      await new Promise((resolve) => setImmediate(resolve));
    }
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
  return signal.cancelled ? null : { perSecond: bins / info.duration, levels };
}

// The highest level under each of `count` bars from start to end (seconds).
function highest(levels, perSecond, start, end, count) {
  const out = new Array(count).fill(0);
  const from = start * perSecond;
  const each = ((end - start) * perSecond) / count;
  for (let i = 0; i < count; i++) {
    const a = Math.floor(from + i * each + 1e-6);
    const b = Math.min(levels.length, Math.max(a + 1, Math.ceil(from + (i + 1) * each - 1e-6)));
    for (let k = Math.max(0, a); k < b; k++) if (levels[k] > out[i]) out[i] = levels[k];
  }
  return out;
}

// 0 to 255 on the scale the interface draws.
const drawn = (v) => (v > 0 ? Math.max(0, Math.min(255, Math.round(((20 * Math.log10(v) + RANGE_DB) / RANGE_DB) * 255))) : 0);
const barsOf = (levels, perSecond, start, end, count) => highest(levels, perSecond, start, end, count).map(drawn);

// The whole recording as one row of bars: how much is going on, from the least (low, but
// there) to the most (full height). The highest level alone would be high nearly everywhere.
function meanBars(channels, perSecond, duration, count) {
  const sum = new Array(count).fill(0);
  for (const levels of channels) highest(levels, perSecond, 0, duration, count).forEach((v, i) => (sum[i] += v));
  const low = Math.min(...sum), high = Math.max(...sum);
  if (!high) return sum;
  return sum.map((v) => Math.round(255 * (high > low ? 0.12 + (0.88 * (v - low)) / (high - low) : 0.5)));
}

module.exports = { readLevels, barsOf, meanBars, drawn };
