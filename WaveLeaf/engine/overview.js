'use strict';
// Per-channel peak overview for drawing small waveforms. Read-only.
const fs = require('fs');
const { inspect } = require('./wav');

const FULL_SCAN_LIMIT = 256 * 1024 * 1024; // above this, sample the file instead of reading all of it
const SAMPLED_FRAMES_PER_BIN = 4096;
const READ_BYTES = 4 * 1024 * 1024;

// Returns { bins, peaks: [Float32Array per channel], max: [number per channel], approximate }
// Values are linear amplitude where 1.0 is full scale.
function overview(infoOrPath, bins) {
  const info = typeof infoOrPath === 'string' ? inspect(infoOrPath) : infoOrPath;
  bins = Math.max(1, Math.min(bins || 96, info.frames));
  const f = info.format;
  const ch = f.channels;
  const bps = f.bytesPerSample;
  const block = f.blockAlign;
  const full = info.data.size <= FULL_SCAN_LIMIT;
  const peaks = [];
  const max = new Array(ch).fill(0);
  for (let c = 0; c < ch; c++) peaks.push(new Float32Array(bins));
  const perBin = info.frames / bins;
  const buf = Buffer.allocUnsafe(Math.max(block, Math.floor(READ_BYTES / block) * block));
  const framesPerRead = buf.length / block;
  const fd = fs.openSync(info.path, 'r');
  try {
    for (let b = 0; b < bins; b++) {
      const start = Math.floor(b * perBin);
      let count = Math.max(1, Math.floor((b + 1) * perBin) - start);
      if (!full) count = Math.min(count, SAMPLED_FRAMES_PER_BIN);
      let done = 0;
      while (done < count) {
        const want = Math.min(framesPerRead, count - done);
        const got = fs.readSync(fd, buf, 0, want * block, info.data.offset + (start + done) * block);
        const frames = Math.floor(got / block);
        if (frames === 0) break;
        for (let c = 0; c < ch; c++) {
          let peak = peaks[c][b];
          let p = c * bps;
          for (let i = 0; i < frames; i++, p += block) {
            let v;
            if (f.isFloat) {
              v = buf.readFloatLE(p);
              if (v !== v) v = 0;
            } else if (bps === 3) v = ((buf[p] | (buf[p + 1] << 8) | (buf[p + 2] << 16)) << 8 >> 8) / 8388608;
            else if (bps === 2) v = ((buf[p] | (buf[p + 1] << 8)) << 16 >> 16) / 32768;
            else if (bps === 4) v = (buf[p] | (buf[p + 1] << 8) | (buf[p + 2] << 16) | (buf[p + 3] << 24)) / 2147483648;
            else v = (buf[p] - 128) / 128;
            if (v < 0) v = -v;
            if (v > peak) peak = v;
          }
          peaks[c][b] = peak;
          if (peak > max[c]) max[c] = peak;
        }
        done += frames;
      }
    }
  } finally {
    fs.closeSync(fd);
  }
  return { bins, peaks, max, approximate: !full };
}

module.exports = { overview };
