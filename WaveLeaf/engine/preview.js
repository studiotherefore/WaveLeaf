'use strict';
// Writes a short stereo WAV of one channel (or a left/right pair) from a given
// point in a recording, for auditioning before import. Sample bytes are copied
// unchanged; a mono channel is written to both sides so it plays centred. The device
// only needs this for a recording that Live's player cannot play directly.
const fs = require('fs');
const path = require('path');
const { inspect, WavError, FORMAT_FLOAT, FORMAT_PCM } = require('./wav');
const { writeAll } = require('./extract');

const MAX_SECONDS = 30;

// options: { left, right (optional), startFrame, frames, outPath }
// Returns { path, startFrame, frames, seconds, sampleRate }; at most 30 seconds long.
function preview(infoOrPath, options) {
  const info = typeof infoOrPath === 'string' ? inspect(infoOrPath) : infoOrPath;
  const f = info.format;
  const left = options.left;
  const right = options.right || left;
  for (const c of [left, right]) {
    if (!Number.isInteger(c) || c < 1 || c > f.channels) throw new WavError('Channel ' + c + ' does not exist (the file has ' + f.channels + ' channels).');
  }
  const startFrame = options.startFrame;
  if (!Number.isInteger(startFrame) || startFrame < 0 || startFrame >= info.frames) throw new WavError('The range does not fit this recording.');
  const frames = Math.max(1, Math.min(options.frames, info.frames - startFrame, MAX_SECONDS * f.sampleRate));

  const bps = f.bytesPerSample;
  const block = f.blockAlign;
  const dataSize = frames * bps * 2;
  const fmtSize = f.isFloat ? 18 : 16;
  const head = Buffer.alloc(12 + 8 + fmtSize + 8);
  head.write('RIFF', 0, 'latin1');
  head.writeUInt32LE(head.length - 8 + dataSize, 4);
  head.write('WAVE', 8, 'latin1');
  head.write('fmt ', 12, 'latin1');
  head.writeUInt32LE(fmtSize, 16);
  head.writeUInt16LE(f.isFloat ? FORMAT_FLOAT : FORMAT_PCM, 20);
  head.writeUInt16LE(2, 22);
  head.writeUInt32LE(f.sampleRate, 24);
  head.writeUInt32LE(f.sampleRate * bps * 2, 28);
  head.writeUInt16LE(bps * 2, 32);
  head.writeUInt16LE(f.bitsPerSample, 34);
  const dataAt = 20 + fmtSize;
  head.write('data', dataAt, 'latin1');
  head.writeUInt32LE(dataSize, dataAt + 4);

  fs.mkdirSync(path.dirname(options.outPath), { recursive: true });
  const src = fs.openSync(info.path, 'r');
  let dst;
  try {
    dst = fs.openSync(options.outPath, 'w');
    writeAll(dst, head, head.length);
    const perRead = Math.max(1, Math.floor((4 * 1024 * 1024) / block));
    const inBuf = Buffer.allocUnsafe(perRead * block);
    const outBuf = Buffer.allocUnsafe(perRead * bps * 2);
    const lo = (left - 1) * bps;
    const ro = (right - 1) * bps;
    let done = 0;
    while (done < frames) {
      const want = Math.min(perRead, frames - done);
      const got = fs.readSync(src, inBuf, 0, want * block, info.data.offset + (startFrame + done) * block);
      if (got !== want * block) throw new WavError('Unexpected end of file while reading audio.');
      for (let i = 0, ip = 0, op = 0; i < want; i++, ip += block) {
        for (let k = 0; k < bps; k++) outBuf[op++] = inBuf[ip + lo + k];
        for (let k = 0; k < bps; k++) outBuf[op++] = inBuf[ip + ro + k];
      }
      writeAll(dst, outBuf, want * bps * 2);
      done += want;
    }
  } finally {
    fs.closeSync(src);
    if (dst !== undefined) fs.closeSync(dst);
  }
  return {
    path: options.outPath,
    startFrame,
    frames,
    seconds: frames / f.sampleRate,
    sampleRate: f.sampleRate,
  };
}

module.exports = { preview };
