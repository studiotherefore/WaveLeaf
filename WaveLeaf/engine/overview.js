'use strict';
// Per-channel peaks, for drawing small waveforms and finding silent channels. Read-only.
const fs = require('fs');
const { inspect } = require('./wav');

const SILENT = 0.0001; // -80 dBFS: a channel that never gets above this is silent
const FULL_SCAN_LIMIT = 256 * 1024 * 1024; // above this, sample the file instead of reading all of it
const SAMPLED_FRAMES_PER_BIN = 4096;
const READ_BYTES = 4 * 1024 * 1024;

// The highest of `peak` and one channel's samples in `frames` frames of interleaved
// audio. `offset` is the channel's first byte. Linear amplitude, 1.0 is full scale.
function peakOf(buf, frames, offset, format, peak) {
  const block = format.blockAlign;
  const bps = format.bytesPerSample;
  for (let i = 0, p = offset; i < frames; i++, p += block) {
    let v;
    if (format.isFloat) {
      v = buf.readFloatLE(p);
      if (v !== v) v = 0;
    } else if (bps === 3) v = ((buf[p] | (buf[p + 1] << 8) | (buf[p + 2] << 16)) << 8 >> 8) / 8388608;
    else if (bps === 2) v = ((buf[p] | (buf[p + 1] << 8)) << 16 >> 16) / 32768;
    else if (bps === 4) v = (buf[p] | (buf[p + 1] << 8) | (buf[p + 2] << 16) | (buf[p + 3] << 24)) / 2147483648;
    else v = (buf[p] - 128) / 128;
    if (v < 0) v = -v;
    if (v > peak) peak = v;
  }
  return peak;
}

// Yields one read at a time: { bin, frames, buf }. With `perBin` set, at most that many
// frames are read from the start of each bin.
function* reads(info, bins, perBin) {
  const block = info.format.blockAlign;
  const buf = Buffer.allocUnsafe(Math.max(block, Math.floor(READ_BYTES / block) * block));
  const framesPerRead = buf.length / block;
  const binFrames = info.frames / bins;
  const fd = fs.openSync(info.path, 'r');
  try {
    for (let bin = 0; bin < bins; bin++) {
      const start = Math.floor(bin * binFrames);
      let count = Math.max(1, Math.floor((bin + 1) * binFrames) - start);
      if (perBin) count = Math.min(count, perBin);
      for (let done = 0; done < count; ) {
        const want = Math.min(framesPerRead, count - done);
        const got = fs.readSync(fd, buf, 0, want * block, info.data.offset + (start + done) * block);
        const frames = Math.floor(got / block);
        if (frames === 0) break;
        yield { bin, frames, buf };
        done += frames;
      }
    }
  } finally {
    fs.closeSync(fd);
  }
}

const binCount = (info, bins) => Math.max(1, Math.min(bins || 96, info.frames));

// Returns { bins, peaks: [Float32Array per channel], max: [number per channel], approximate }.
// Files over options.fullScanLimit bytes are only sampled, and a short sound can be
// missed; `approximate` is then true. scanChannels() settles such cases.
function overview(infoOrPath, bins, options) {
  const info = typeof infoOrPath === 'string' ? inspect(infoOrPath) : infoOrPath;
  bins = binCount(info, bins);
  const f = info.format;
  const limit = (options && options.fullScanLimit) || FULL_SCAN_LIMIT;
  const full = info.data.size <= limit;
  const peaks = [];
  const max = new Array(f.channels).fill(0);
  for (let c = 0; c < f.channels; c++) peaks.push(new Float32Array(bins));
  for (const { bin, frames, buf } of reads(info, bins, full ? 0 : SAMPLED_FRAMES_PER_BIN)) {
    for (let c = 0; c < f.channels; c++) {
      const peak = peakOf(buf, frames, c * f.bytesPerSample, f, peaks[c][bin]);
      peaks[c][bin] = peak;
      if (peak > max[c]) max[c] = peak;
    }
  }
  return { bins, peaks, max, approximate: !full };
}

// Reads every sample of the given channels (1-based), letting other work run between
// reads. options: { bins, signal: { cancelled } }. Resolves to { peaks, max }, keyed by
// channel number, or to null if cancelled.
async function scanChannels(info, channels, options) {
  options = options || {};
  const bins = binCount(info, options.bins);
  const f = info.format;
  const peaks = {};
  const max = {};
  for (const c of channels) {
    peaks[c] = new Float32Array(bins);
    max[c] = 0;
  }
  for (const { bin, frames, buf } of reads(info, bins, 0)) {
    if (options.signal && options.signal.cancelled) return null;
    for (const c of channels) {
      const peak = peakOf(buf, frames, (c - 1) * f.bytesPerSample, f, peaks[c][bin]);
      peaks[c][bin] = peak;
      if (peak > max[c]) max[c] = peak;
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
  return { peaks, max };
}

module.exports = { overview, scanChannels, peakOf, SILENT };
