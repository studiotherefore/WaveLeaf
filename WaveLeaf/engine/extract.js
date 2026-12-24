'use strict';
// WaveLeaf engine: split an interleaved WAV into mono / stereo WAV files by
// copying sample bytes. Nothing is decoded, scaled, dithered or resampled.
const fs = require('fs');
const path = require('path');
const { inspect, WavError, FORMAT_FLOAT, FORMAT_PCM } = require('./wav');

const MAX_OUTPUT_DATA = 0xffffffff - 4096; // plain RIFF limit per output file
const BLOCK_BYTES = 8 * 1024 * 1024;
const TIME_REFERENCE_AT = 338; // byte offset of the 64-bit TimeReference in a bext chunk

function sanitize(name) {
  return String(name).replace(/[\/\\:*?"<>|\x00-\x1f]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80) || 'untitled';
}

// A disk may take a write in part and say so only through the number it returns. A nearly
// full HFS+ disk does, and a track would end early without an error.
function writeAll(fd, data, length) {
  for (let done = 0; done < length;) {
    const n = fs.writeSync(fd, data, done, length - done);
    if (!n) throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
    done += n;
  }
}

// Build the list of output files from a selection.
// options.channels: array of 1-based channel numbers to import (default all)
// options.pairs: 'auto' | 'none' | [[left, right], ...]
// options.names: { [channelNumber]: customName }
function buildPlan(info, options) {
  options = options || {};
  const count = info.format.channels;
  const selected = new Set(options.channels && options.channels.length ? options.channels : info.channels.map((c) => c.index));
  for (const c of selected) {
    if (!Number.isInteger(c) || c < 1 || c > count) throw new WavError('Channel ' + c + ' does not exist (the file has ' + count + ' channels).');
  }
  let pairs = [];
  if (options.pairs === 'auto' || options.pairs === undefined) pairs = info.suggestedPairs.map((p) => [p.left, p.right]);
  else if (Array.isArray(options.pairs)) pairs = options.pairs;
  const used = new Set();
  const pairOf = {};
  for (const [l, r] of pairs) {
    if (!Number.isInteger(l) || !Number.isInteger(r) || l < 1 || r < 1 || l > count || r > count || l === r) throw new WavError('Invalid stereo pair ' + l + '-' + r + '.');
    if (used.has(l) || used.has(r)) throw new WavError('Channel used in more than one stereo pair.');
    used.add(l);
    used.add(r);
    pairOf[l] = r;
  }
  const names = options.names || {};
  const outputs = [];
  const pairPartner = new Set(Object.values(pairOf));
  for (const ch of info.channels) {
    const i = ch.index;
    if (pairPartner.has(i)) continue;
    if (pairOf[i] !== undefined) {
      const r = pairOf[i];
      if (!selected.has(i) && !selected.has(r)) continue;
      const suggestion = info.suggestedPairs.find((p) => p.left === i && p.right === r);
      const name = names[i] || (suggestion ? suggestion.name : ch.name + ' + ' + info.channels[r - 1].name);
      outputs.push({ channels: [i, r], name, label: i + '+' + r });
    } else if (selected.has(i)) {
      outputs.push({ channels: [i], name: names[i] || ch.name, label: String(i) });
    }
  }
  if (!outputs.length) throw new WavError('No channels selected.');
  return outputs;
}

function uniquePath(dir, base, taken) {
  let candidate = path.join(dir, base + '.wav');
  let n = 2;
  while (taken.has(candidate.toLowerCase()) || fs.existsSync(candidate)) {
    candidate = path.join(dir, base + ' (' + n + ').wav');
    n++;
  }
  taken.add(candidate.toLowerCase());
  return candidate;
}

// "0m18.0s-0m47.0s", or with hours "1h02m18.0s-1h02m47.0s": how a range appears in a file name.
function rangeLabel(startFrame, endFrame, sampleRate) {
  const one = (frame) => {
    const ms = Math.round((frame / sampleRate) * 1000);
    const h = Math.floor(ms / 3600000);
    const m = Math.floor((ms % 3600000) / 60000);
    const s = ((ms % 60000) / 1000).toFixed(3).replace(/0{1,2}$/, '');
    return (h ? h + 'h' + String(m).padStart(2, '0') : m) + 'm' + s + 's';
  };
  return one(startFrame) + '-' + one(endFrame);
}

// The bext chunk with its start time moved forward, so a range keeps true timecode.
function shiftedBext(bextRaw, startFrame) {
  if (!startFrame) return bextRaw;
  const out = Buffer.from(bextRaw);
  out.writeBigUInt64LE(BigInt.asUintN(64, out.readBigUInt64LE(TIME_REFERENCE_AT) + BigInt(startFrame)), TIME_REFERENCE_AT);
  return out;
}

function buildHeader(info, channelCount, dataSize, startFrame) {
  const f = info.format;
  const parts = [];
  const fmtSize = f.isFloat ? 18 : 16;
  const fmt = Buffer.alloc(8 + fmtSize);
  fmt.write('fmt ', 0, 'latin1');
  fmt.writeUInt32LE(fmtSize, 4);
  fmt.writeUInt16LE(f.isFloat ? FORMAT_FLOAT : FORMAT_PCM, 8);
  fmt.writeUInt16LE(channelCount, 10);
  fmt.writeUInt32LE(f.sampleRate, 12);
  fmt.writeUInt32LE(f.sampleRate * f.bytesPerSample * channelCount, 16);
  fmt.writeUInt16LE(f.bytesPerSample * channelCount, 20);
  fmt.writeUInt16LE(f.bitsPerSample, 22);
  parts.push(fmt);
  if (f.isFloat) {
    const fact = Buffer.alloc(12);
    fact.write('fact', 0, 'latin1');
    fact.writeUInt32LE(4, 4);
    fact.writeUInt32LE(Math.min(dataSize / (f.bytesPerSample * channelCount), 0xffffffff), 8);
    parts.push(fact);
  }
  if (info.bextRaw && info.bextRaw.length >= 346) {
    // Carry the Broadcast WAV chunk (timestamp, originator) over.
    const bext = shiftedBext(info.bextRaw, startFrame);
    const h = Buffer.alloc(8);
    h.write('bext', 0, 'latin1');
    h.writeUInt32LE(bext.length, 4);
    parts.push(h, bext);
    if (bext.length % 2) parts.push(Buffer.alloc(1));
  }
  const dataHead = Buffer.alloc(8);
  dataHead.write('data', 0, 'latin1');
  dataHead.writeUInt32LE(dataSize, 4);
  parts.push(dataHead);
  const bodyBefore = Buffer.concat(parts);
  const riff = Buffer.alloc(12);
  riff.write('RIFF', 0, 'latin1');
  riff.writeUInt32LE(4 + bodyBefore.length + dataSize + (dataSize % 2), 4);
  riff.write('WAVE', 8, 'latin1');
  return Buffer.concat([riff, bodyBefore]);
}

function defaultOutputDir(info) {
  const parsed = path.parse(info.path);
  return path.join(parsed.dir, parsed.name + ' (WaveLeaf)');
}

// options: { outputDir, channels, pairs, names, startFrame, endFrame, onProgress(fraction), signal: { cancelled } }
// startFrame and endFrame (not included) choose a range; the default is the whole recording.
async function extract(filePath, options) {
  options = options || {};
  const info = inspect(filePath);
  const f = info.format;
  const plan = buildPlan(info, options);
  const outputDir = path.resolve(options.outputDir || defaultOutputDir(info));
  const startFrame = options.startFrame === undefined ? 0 : options.startFrame;
  const endFrame = options.endFrame === undefined ? info.frames : options.endFrame;
  if (!Number.isInteger(startFrame) || !Number.isInteger(endFrame) || startFrame < 0 || endFrame > info.frames || endFrame <= startFrame) {
    throw new WavError('The range does not fit this recording.');
  }
  const frames = endFrame - startFrame;
  const suffix = frames === info.frames ? '' : '_' + rangeLabel(startFrame, endFrame, f.sampleRate);

  for (const out of plan) {
    out.dataSize = frames * f.bytesPerSample * out.channels.length;
    if (out.dataSize > MAX_OUTPUT_DATA) {
      throw new WavError('Over 4 GB. Import a shorter range. ("' + out.name + '")');
    }
  }
  fs.mkdirSync(outputDir, { recursive: true });

  const stem = sanitize(path.parse(info.path).name);
  const pad = String(f.channels).length;
  const taken = new Set();
  const created = [];
  let src;
  try {
    src = fs.openSync(info.path, 'r');
    for (const out of plan) {
      const number = out.channels.map((c) => String(c).padStart(pad, '0')).join('-');
      out.path = uniquePath(outputDir, stem + '_' + number + '_' + sanitize(out.name) + suffix, taken);
      out.tempPath = out.path + '.part';
      out.fd = fs.openSync(out.tempPath, 'wx');
      created.push(out);
      const head = buildHeader(info, out.channels.length, out.dataSize, startFrame);
      writeAll(out.fd, head, head.length);
    }

    const bps = f.bytesPerSample;
    const block = f.blockAlign;
    const framesPerRead = Math.max(1, Math.floor(BLOCK_BYTES / block));
    const inBuf = Buffer.allocUnsafe(framesPerRead * block);
    for (const out of plan) out.buf = Buffer.allocUnsafe(framesPerRead * bps * out.channels.length);

    let framesDone = 0;
    while (framesDone < frames) {
      if (options.signal && options.signal.cancelled) throw new WavError('Cancelled.');
      const want = Math.min(framesPerRead, frames - framesDone);
      const got = fs.readSync(src, inBuf, 0, want * block, info.data.offset + (startFrame + framesDone) * block);
      if (got !== want * block) throw new WavError('Unexpected end of file while reading audio.');
      for (const out of plan) {
        const ob = out.buf;
        const n = out.channels.length;
        for (let k = 0; k < n; k++) {
          let ip = (out.channels[k] - 1) * bps;
          let op = k * bps;
          const ostep = n * bps;
          if (bps === 3) {
            for (let i = 0; i < want; i++, ip += block, op += ostep) {
              ob[op] = inBuf[ip];
              ob[op + 1] = inBuf[ip + 1];
              ob[op + 2] = inBuf[ip + 2];
            }
          } else if (bps === 2) {
            for (let i = 0; i < want; i++, ip += block, op += ostep) {
              ob[op] = inBuf[ip];
              ob[op + 1] = inBuf[ip + 1];
            }
          } else if (bps === 4) {
            for (let i = 0; i < want; i++, ip += block, op += ostep) {
              ob[op] = inBuf[ip];
              ob[op + 1] = inBuf[ip + 1];
              ob[op + 2] = inBuf[ip + 2];
              ob[op + 3] = inBuf[ip + 3];
            }
          } else {
            for (let i = 0; i < want; i++, ip += block, op += ostep) ob[op] = inBuf[ip];
          }
        }
        writeAll(out.fd, ob, want * bps * n);
      }
      framesDone += want;
      if (options.onProgress) options.onProgress(framesDone / frames);
      await new Promise((resolve) => setImmediate(resolve)); // let cancel / progress through
    }

    for (const out of plan) {
      if (out.dataSize % 2) writeAll(out.fd, Buffer.alloc(1), 1);
      fs.closeSync(out.fd);
      out.fd = null;
    }
    for (const out of plan) {
      fs.renameSync(out.tempPath, out.path);
      out.tempPath = null;
    }
  } catch (e) {
    // Remove only what this job created.
    for (const out of created) {
      try { if (out.fd !== null && out.fd !== undefined) fs.closeSync(out.fd); } catch (_) {}
      try { if (out.tempPath) fs.unlinkSync(out.tempPath); } catch (_) {}
    }
    try { if (fs.readdirSync(outputDir).length === 0) fs.rmdirSync(outputDir); } catch (_) {}
    throw e;
  } finally {
    if (src !== undefined) fs.closeSync(src);
  }

  return {
    source: info.path,
    outputDir,
    sampleRate: f.sampleRate,
    startFrame,
    frames,
    duration: frames / f.sampleRate,
    warnings: info.warnings,
    outputs: plan.map((o) => ({ path: o.path, name: o.name, channels: o.channels, stereo: o.channels.length === 2 })),
  };
}

module.exports = { extract, writeAll, rangeLabel, buildPlan, defaultOutputDir, sanitize };
