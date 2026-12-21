'use strict';
// WaveLeaf engine: split an interleaved WAV into mono / stereo WAV files by
// copying sample bytes. Nothing is decoded, scaled, dithered or resampled.
const fs = require('fs');
const path = require('path');
const { inspect, WavError, FORMAT_FLOAT, FORMAT_PCM } = require('./wav');

const MAX_OUTPUT_DATA = 0xffffffff - 4096; // plain RIFF limit per output file
const BLOCK_BYTES = 8 * 1024 * 1024;

function sanitize(name) {
  return String(name).replace(/[\/\\:*?"<>|\x00-\x1f]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80) || 'untitled';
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

function buildHeader(info, channelCount, dataSize) {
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
    // Carry the Broadcast WAV chunk (timestamp, originator) over unchanged.
    const h = Buffer.alloc(8);
    h.write('bext', 0, 'latin1');
    h.writeUInt32LE(info.bextRaw.length, 4);
    parts.push(h, info.bextRaw);
    if (info.bextRaw.length % 2) parts.push(Buffer.alloc(1));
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

// options: { outputDir, channels, pairs, names, onProgress(fraction), signal: { cancelled } }
async function extract(filePath, options) {
  options = options || {};
  const info = inspect(filePath);
  const f = info.format;
  const plan = buildPlan(info, options);
  const outputDir = path.resolve(options.outputDir || defaultOutputDir(info));

  for (const out of plan) {
    out.dataSize = info.frames * f.bytesPerSample * out.channels.length;
    if (out.dataSize > MAX_OUTPUT_DATA) {
      throw new WavError('"' + out.name + '" would be larger than 4 GB, which is not supported yet. Import a shorter recording.');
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
      out.path = uniquePath(outputDir, stem + '_' + number + '_' + sanitize(out.name), taken);
      out.tempPath = out.path + '.part';
      out.fd = fs.openSync(out.tempPath, 'wx');
      created.push(out);
      fs.writeSync(out.fd, buildHeader(info, out.channels.length, out.dataSize));
    }

    const bps = f.bytesPerSample;
    const block = f.blockAlign;
    const framesPerRead = Math.max(1, Math.floor(BLOCK_BYTES / block));
    const inBuf = Buffer.allocUnsafe(framesPerRead * block);
    for (const out of plan) out.buf = Buffer.allocUnsafe(framesPerRead * bps * out.channels.length);

    let framesDone = 0;
    while (framesDone < info.frames) {
      if (options.signal && options.signal.cancelled) throw new WavError('Cancelled.');
      const want = Math.min(framesPerRead, info.frames - framesDone);
      const got = fs.readSync(src, inBuf, 0, want * block, info.data.offset + framesDone * block);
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
        fs.writeSync(out.fd, ob, 0, want * bps * n);
      }
      framesDone += want;
      if (options.onProgress) options.onProgress(framesDone / info.frames);
      await new Promise((resolve) => setImmediate(resolve)); // let cancel / progress through
    }

    for (const out of plan) {
      if (out.dataSize % 2) fs.writeSync(out.fd, Buffer.alloc(1));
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
    frames: info.frames,
    duration: info.duration,
    warnings: info.warnings,
    outputs: plan.map((o) => ({ path: o.path, name: o.name, channels: o.channels, stereo: o.channels.length === 2 })),
  };
}

module.exports = { extract, buildPlan, defaultOutputDir, sanitize };
