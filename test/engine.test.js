'use strict';
// Run with: node --test WaveLeaf/test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { inspect } = require('../WaveLeaf/engine/wav');
const { execFileSync } = require('child_process');
const { extract, rangeLabel } = require('../WaveLeaf/engine/extract');
const { overview, scanChannels, SILENT } = require('../WaveLeaf/engine/overview');
const { preview } = require('../WaveLeaf/engine/preview');
const { readLevels, barsOf, meanBars } = require('../WaveLeaf/engine/levels');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'waveleaf-test-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

function chunk(id, body) {
  const h = Buffer.alloc(8);
  h.write(id, 0, 'latin1');
  h.writeUInt32LE(body.length, 4);
  return Buffer.concat([h, body, Buffer.alloc(body.length % 2)]);
}

function fmtChunk({ channels, rate = 48000, bits, float = false, extensible = false }) {
  const bps = bits / 8;
  const b = Buffer.alloc(extensible ? 40 : 16);
  b.writeUInt16LE(extensible ? 0xfffe : float ? 3 : 1, 0);
  b.writeUInt16LE(channels, 2);
  b.writeUInt32LE(rate, 4);
  b.writeUInt32LE(rate * bps * channels, 8);
  b.writeUInt16LE(bps * channels, 12);
  b.writeUInt16LE(bits, 14);
  if (extensible) {
    b.writeUInt16LE(22, 16);
    b.writeUInt16LE(bits, 18);
    b.writeUInt32LE(0, 20);
    Buffer.from((float ? '0300' : '0100') + '000000001000800000aa00389b71', 'hex').copy(b, 24);
  }
  return chunk('fmt ', b);
}

// Deterministic sample bytes: every byte depends on frame, channel and byte position.
function audio({ channels, bits, frames, float = false, hot = false }) {
  const bps = bits / 8;
  const buf = Buffer.alloc(frames * channels * bps);
  for (let f = 0; f < frames; f++) {
    for (let c = 0; c < channels; c++) {
      const at = (f * channels + c) * bps;
      if (float) buf.writeFloatLE(hot ? 4.5 * (c + 1) * (f % 2 ? -1 : 1) : Math.sin(f * 0.01 * (c + 1)), at);
      else for (let k = 0; k < bps; k++) buf[at + k] = (f * 31 + c * 17 + k * 7 + 3) & 0xff;
    }
  }
  return buf;
}

function bextChunk(description) {
  const b = Buffer.alloc(602);
  b.write(description, 0, 'latin1');
  b.write('TestRecorder', 256, 'latin1');
  b.write('2026-12-21', 320, 'latin1');
  b.write('10:11:12', 330, 'latin1');
  b.writeUInt32LE(123456, 338);
  return chunk('bext', b);
}

function ixmlChunk(names) {
  const tracks = names.map((n, i) => '<TRACK><CHANNEL_INDEX>' + (i + 1) + '</CHANNEL_INDEX><INTERLEAVE_INDEX>' + (i + 1) + '</INTERLEAVE_INDEX><NAME>' + n + '</NAME></TRACK>').join('');
  return chunk('iXML', Buffer.from('<?xml version="1.0" encoding="UTF-8"?><BWFXML><PROJECT>Proj</PROJECT><SCENE>12A</SCENE><TAKE>3</TAKE><TRACK_LIST><TRACK_COUNT>' + names.length + '</TRACK_COUNT>' + tracks + '</TRACK_LIST></BWFXML>', 'utf8'));
}

let counter = 0;
function writeWav(spec, { before = [], after = [], name } = {}) {
  const pcm = audio(spec);
  const body = Buffer.concat([Buffer.from('WAVE', 'latin1'), ...before, fmtChunk(spec), chunk('data', pcm), ...after]);
  const head = Buffer.alloc(8);
  head.write('RIFF', 0, 'latin1');
  head.writeUInt32LE(body.length, 4);
  const file = path.join(tmp, name || 'fixture' + ++counter + '.wav');
  fs.writeFileSync(file, Buffer.concat([head, body]));
  return { file, pcm };
}

function channelBytes(pcm, spec, chans) {
  const bps = spec.bits / 8;
  const out = Buffer.alloc(spec.frames * bps * chans.length);
  for (let f = 0; f < spec.frames; f++) {
    chans.forEach((c, k) => pcm.copy(out, (f * chans.length + k) * bps, (f * spec.channels + c - 1) * bps, (f * spec.channels + c) * bps));
  }
  return out;
}

function dataOf(file) {
  const info = inspect(file);
  return { info, data: fs.readFileSync(file).subarray(info.data.offset, info.data.offset + info.data.size) };
}

function sha(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

async function roundTrip(spec, extra) {
  const { file, pcm } = writeWav(spec, extra);
  const before = sha(file);
  const result = await extract(file, { pairs: 'none' });
  assert.strictEqual(result.outputs.length, spec.channels);
  result.outputs.forEach((o, i) => {
    const { info, data } = dataOf(o.path);
    assert.strictEqual(info.format.channels, 1);
    assert.strictEqual(info.format.sampleRate, spec.rate || 48000);
    assert.strictEqual(info.format.bitsPerSample, spec.bits);
    assert.strictEqual(info.format.isFloat, !!spec.float);
    assert.strictEqual(info.frames, spec.frames);
    assert.ok(data.equals(channelBytes(pcm, spec, [i + 1])), 'channel ' + (i + 1) + ' bytes differ');
  });
  assert.strictEqual(sha(file), before, 'source file was modified');
  assert.deepStrictEqual(fs.readdirSync(result.outputDir).filter((n) => n.endsWith('.part')), []);
  return result;
}

test('4-channel 16-bit PCM splits byte-exact', () => roundTrip({ channels: 4, bits: 16, frames: 1000 }));
test('8-channel 24-bit PCM splits byte-exact', () => roundTrip({ channels: 8, bits: 24, frames: 1001, rate: 96000 }));
test('10-channel 32-bit float splits byte-exact', () => roundTrip({ channels: 10, bits: 32, float: true, frames: 777 }));
test('32-channel 24-bit PCM splits byte-exact', () => roundTrip({ channels: 32, bits: 24, frames: 333 }));
test('WAVE_FORMAT_EXTENSIBLE PCM and float', async () => {
  await roundTrip({ channels: 6, bits: 24, frames: 500, extensible: true });
  await roundTrip({ channels: 6, bits: 32, float: true, frames: 500, extensible: true });
});

test('float samples above full scale are preserved', async () => {
  const spec = { channels: 2, bits: 32, float: true, hot: true, frames: 64 };
  const r = await roundTrip(spec);
  const { data } = dataOf(r.outputs[1].path);
  assert.strictEqual(data.readFloatLE(0), 9);
  assert.strictEqual(data.readFloatLE(4), -9);
});

test('unknown chunks, odd padding and metadata before and after data', async () => {
  const junk = chunk('JUNK', Buffer.alloc(27, 1));
  const odd = chunk('xtra', Buffer.from('abc'));
  const names = ['Boom', 'Lav 1', 'Lav &amp; 2'];
  const spec = { channels: 3, bits: 24, frames: 301 }; // odd data size too
  const r = await roundTrip(spec, { before: [junk, bextChunk('hello'), odd], after: [ixmlChunk(names), chunk('LIST', Buffer.from('INFOISFT\x04\x00\x00\x00abc\x00', 'latin1'))] });
  const info = inspect(r.source);
  assert.deepStrictEqual(info.channels.map((c) => c.name), ['Boom', 'Lav 1', 'Lav & 2']);
  assert.strictEqual(info.ixml.scene, '12A');
  assert.strictEqual(info.ixml.take, '3');
  assert.strictEqual(info.bext.timeReference, 123456);
  assert.ok(path.basename(r.outputs[0].path).includes('Boom'));
  // bext is carried into the outputs
  assert.strictEqual(inspect(r.outputs[0].path).bext.timeReference, 123456);
});

test('missing metadata gives numbered names and no pairs', () => {
  const { file } = writeWav({ channels: 4, bits: 16, frames: 10 });
  const info = inspect(file);
  assert.deepStrictEqual(info.channels.map((c) => c.name), ['Ch 1', 'Ch 2', 'Ch 3', 'Ch 4']);
  assert.deepStrictEqual(info.suggestedPairs, []);
});

test('bext sTRK names are used when iXML is absent', () => {
  const { file } = writeWav({ channels: 2, bits: 16, frames: 10 }, { before: [bextChunk('sSPEED=025.000-ND\r\nsTRK1=Boom\r\nsTRK2=Lav\r\n')] });
  assert.deepStrictEqual(inspect(file).channels.map((c) => c.name), ['Boom', 'Lav']);
});

test('L/R names suggest a stereo pair and extract interleaved stereo', async () => {
  const spec = { channels: 4, bits: 24, frames: 200 };
  const { file, pcm } = writeWav(spec, { before: [ixmlChunk(['MixL', 'MixR', 'Boom', 'Lav'])] });
  const info = inspect(file);
  assert.deepStrictEqual(info.suggestedPairs, [{ left: 1, right: 2, name: 'Mix' }]);
  const r = await extract(file, { pairs: 'auto' });
  assert.deepStrictEqual(r.outputs.map((o) => o.channels), [[1, 2], [3], [4]]);
  const { info: oi, data } = dataOf(r.outputs[0].path);
  assert.strictEqual(oi.format.channels, 2);
  assert.ok(data.equals(channelBytes(pcm, spec, [1, 2])));
  assert.strictEqual(r.outputs[0].name, 'Mix');
});

test('channel selection and explicit pairs', async () => {
  const spec = { channels: 6, bits: 16, frames: 50 };
  const { file, pcm } = writeWav(spec);
  const r = await extract(file, { channels: [2, 5, 6], pairs: [[5, 6]] });
  assert.deepStrictEqual(r.outputs.map((o) => o.channels), [[2], [5, 6]]);
  assert.ok(dataOf(r.outputs[1].path).data.equals(channelBytes(pcm, spec, [5, 6])));
  await assert.rejects(extract(file, { channels: [7] }), /does not exist/);
});

test('existing files are never overwritten', async () => {
  const { file } = writeWav({ channels: 2, bits: 16, frames: 20 });
  const a = await extract(file, { pairs: 'none' });
  const hashes = a.outputs.map((o) => sha(o.path));
  const b = await extract(file, { pairs: 'none' });
  assert.notDeepStrictEqual(a.outputs.map((o) => o.path), b.outputs.map((o) => o.path));
  assert.ok(b.outputs[0].path.endsWith(' (2).wav'));
  assert.deepStrictEqual(a.outputs.map((o) => sha(o.path)), hashes);
});

test('cancellation removes temporary files', async () => {
  const { file } = writeWav({ channels: 2, bits: 16, frames: 20 }, { name: 'cancel.wav' });
  const signal = { cancelled: true };
  await assert.rejects(extract(file, { signal }), /Cancelled/);
  assert.ok(!fs.existsSync(path.join(tmp, 'cancel (WaveLeaf)')));
});

test('truncated file is imported up to the last whole frame, with a warning', async () => {
  const spec = { channels: 4, bits: 16, frames: 100 };
  const { file, pcm } = writeWav(spec);
  const full = fs.readFileSync(file);
  fs.writeFileSync(file, full.subarray(0, full.length - 403)); // cut mid-frame
  const info = inspect(file);
  assert.strictEqual(info.frames, 49);
  assert.ok(info.warnings.some((w) => /truncated/.test(w)));
  const r = await extract(file, { pairs: 'none' });
  assert.ok(dataOf(r.outputs[3].path).data.equals(channelBytes(pcm, { ...spec, frames: 49 }, [4])));
});

test('RF64 with ds64 sizes is read', async () => {
  const spec = { channels: 3, bits: 24, frames: 100 };
  const pcm = audio(spec);
  const ds = Buffer.alloc(28);
  ds.writeUInt32LE(pcm.length, 8);
  ds.writeUInt32LE(spec.frames, 16);
  const dataHead = Buffer.alloc(8);
  dataHead.write('data', 0, 'latin1');
  dataHead.writeUInt32LE(0xffffffff, 4);
  const head = Buffer.alloc(12);
  head.write('RF64', 0, 'latin1');
  head.writeUInt32LE(0xffffffff, 4);
  head.write('WAVE', 8, 'latin1');
  const file = path.join(tmp, 'rf64.wav');
  fs.writeFileSync(file, Buffer.concat([head, chunk('ds64', ds), fmtChunk(spec), dataHead, pcm, ixmlChunk(['A', 'B', 'C'])]));
  const info = inspect(file);
  assert.strictEqual(info.container, 'RF64');
  assert.strictEqual(info.frames, 100);
  assert.deepStrictEqual(info.channels.map((c) => c.name), ['A', 'B', 'C']);
  const r = await extract(file, { pairs: 'none' });
  assert.ok(dataOf(r.outputs[2].path).data.equals(channelBytes(pcm, spec, [3])));
});

test('malformed and unsupported files are rejected clearly', () => {
  const bad = (name, buf, re) => {
    const file = path.join(tmp, name);
    fs.writeFileSync(file, buf);
    assert.throws(() => inspect(file), re);
  };
  bad('empty.wav', Buffer.alloc(0), /too small/);
  bad('text.wav', Buffer.from('this is not audio at all'), /Not a WAV/);
  const riff = (chunks) => {
    const body = Buffer.concat([Buffer.from('WAVE', 'latin1'), ...chunks]);
    const h = Buffer.alloc(8);
    h.write('RIFF', 0, 'latin1');
    h.writeUInt32LE(body.length, 4);
    return Buffer.concat([h, body]);
  };
  bad('nofmt.wav', riff([chunk('data', Buffer.alloc(8))]), /no fmt/);
  bad('nodata.wav', riff([fmtChunk({ channels: 2, bits: 16 })]), /no data/);
  bad('empty-data.wav', riff([fmtChunk({ channels: 2, bits: 16 }), chunk('data', Buffer.alloc(0))]), /no audio/);
  const mp3 = fmtChunk({ channels: 2, bits: 16 });
  mp3.writeUInt16LE(0x55, 8);
  bad('mp3.wav', riff([mp3, chunk('data', Buffer.alloc(8))]), /Unsupported audio encoding/);
  const f64 = fmtChunk({ channels: 1, bits: 64, float: true });
  bad('f64.wav', riff([f64, chunk('data', Buffer.alloc(8))]), /Unsupported floating-point/);
  assert.throws(() => inspect(path.join(tmp, 'does-not-exist.wav')), /Cannot open/);
});

test('large file stays within bounded memory', async () => {
  // ~230 MB, 8 channels of 24-bit: written in pieces so the test itself stays small.
  const spec = { channels: 8, bits: 24, frames: 200000 };
  const piece = audio(spec);
  const reps = 48;
  const file = path.join(tmp, 'large.wav');
  const fd = fs.openSync(file, 'w');
  const head = Buffer.alloc(12);
  head.write('RIFF', 0, 'latin1');
  const fmtC = fmtChunk(spec);
  head.writeUInt32LE(4 + fmtC.length + 8 + piece.length * reps, 4);
  head.write('WAVE', 8, 'latin1');
  const dh = Buffer.alloc(8);
  dh.write('data', 0, 'latin1');
  dh.writeUInt32LE(piece.length * reps, 4);
  fs.writeSync(fd, Buffer.concat([head, fmtC, dh]));
  for (let i = 0; i < reps; i++) fs.writeSync(fd, piece);
  fs.closeSync(fd);
  if (global.gc) global.gc();
  const base = process.memoryUsage().rss;
  let peak = 0;
  const r = await extract(file, { pairs: 'none', onProgress: () => { peak = Math.max(peak, process.memoryUsage().rss - base); } });
  assert.ok(peak < 120 * 1024 * 1024, 'memory grew by ' + Math.round(peak / 1048576) + ' MB');
  const one = channelBytes(piece, spec, [8]);
  const { info, data } = dataOf(r.outputs[7].path);
  assert.strictEqual(info.frames, spec.frames * reps);
  assert.ok(data.subarray(0, one.length).equals(one));
  assert.ok(data.subarray(one.length * (reps - 1)).equals(one));
});

test('overview reports per-channel peaks and finds silent channels', () => {
  const frames = 4800;
  for (const spec of [{ bits: 16, full: 32768 }, { bits: 24, full: 8388608 }, { bits: 32, float: true, full: 1 }]) {
    const bps = spec.bits / 8;
    const pcm = Buffer.alloc(frames * 3 * bps);
    // ch1: one negative spike at half scale in the last tenth; ch2: silent; ch3: constant quarter scale
    const put = (frame, c, v) => {
      const at = (frame * 3 + c) * bps;
      if (spec.float) pcm.writeFloatLE(v, at);
      else pcm.writeIntLE(Math.round(v * spec.full), at, bps);
    };
    put(4700, 0, -0.5);
    for (let f = 0; f < frames; f++) put(f, 2, 0.25);
    const body = Buffer.concat([Buffer.from('WAVE', 'latin1'), fmtChunk({ channels: 3, bits: spec.bits, float: spec.float }), chunk('data', pcm)]);
    const head = Buffer.alloc(8);
    head.write('RIFF', 0, 'latin1');
    head.writeUInt32LE(body.length, 4);
    const file = path.join(tmp, 'overview' + spec.bits + '.wav');
    fs.writeFileSync(file, Buffer.concat([head, body]));
    const o = overview(file, 10);
    assert.strictEqual(o.bins, 10);
    assert.ok(Math.abs(o.max[0] - 0.5) < 1e-4);
    assert.strictEqual(o.max[1], 0);
    assert.ok(Math.abs(o.max[2] - 0.25) < 1e-4);
    assert.ok(o.peaks[0][9] > 0.49 && o.peaks[0][0] === 0);
    assert.ok(o.peaks[2].every((v) => Math.abs(v - 0.25) < 1e-4));
  }
});

test('preview writes the requested slice as stereo, mono channels on both sides', () => {
  for (const spec of [{ channels: 6, bits: 24, frames: 48000 }, { channels: 4, bits: 32, float: true, frames: 48000 }, { channels: 3, bits: 16, frames: 48000 }]) {
    const { file, pcm } = writeWav(spec);
    const before = sha(file);
    const bps = spec.bits / 8;
    const out = path.join(tmp, 'previews', 'p' + spec.bits + '.wav');

    // a stereo pair from a quarter of the way in, a quarter of a second long
    const a = preview(file, { left: 2, right: 3, startFrame: 12000, frames: 12000, outPath: out });
    assert.strictEqual(a.startFrame, 12000);
    assert.strictEqual(a.frames, 12000);
    let got = dataOf(out);
    assert.strictEqual(got.info.format.channels, 2);
    assert.strictEqual(got.info.format.bitsPerSample, spec.bits);
    assert.strictEqual(got.info.format.isFloat, !!spec.float);
    assert.strictEqual(got.info.frames, 12000);
    const whole = channelBytes(pcm, spec, [2, 3]);
    assert.ok(got.data.equals(whole.subarray(12000 * bps * 2, 24000 * bps * 2)));

    // a mono channel is duplicated; a request past the end is cut short
    const b = preview(file, { left: 1, startFrame: 47520, frames: 48000 * 30, outPath: out });
    assert.strictEqual(b.startFrame, 47520);
    assert.strictEqual(b.frames, 480);
    got = dataOf(out);
    assert.ok(got.data.equals(channelBytes(pcm, spec, [1, 1]).subarray(47520 * bps * 2)));

    assert.throws(() => preview(file, { left: spec.channels + 1, outPath: out }), /does not exist/);
    assert.strictEqual(sha(file), before, 'source file was modified');
  }
});

// ---------- ranges ----------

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
  const timed = bextChunk('');
  timed.writeUInt32LE(0xfffffff0, 8 + 338);
  timed.writeUInt32LE(1, 8 + 342);
  const { file } = writeWav({ channels: 1, bits: 16, frames: 1000 }, { before: [timed] });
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
  // A sparse RF64 file: 1 channel, 32-bit, 1.2 billion frames, almost none of it on disk.
  const frames = 1200000000;
  const dataBytes = frames * 4;
  const ds = Buffer.alloc(28);
  ds.writeBigUInt64LE(BigInt(dataBytes), 8);
  ds.writeBigUInt64LE(BigInt(frames), 16);
  const head = Buffer.alloc(12);
  head.write('RF64', 0, 'latin1');
  head.writeUInt32LE(0xffffffff, 4);
  head.write('WAVE', 8, 'latin1');
  const dataHead = Buffer.alloc(8);
  dataHead.write('data', 0, 'latin1');
  dataHead.writeUInt32LE(0xffffffff, 4);
  const front = Buffer.concat([head, chunk('ds64', ds), fmtChunk({ channels: 1, bits: 32 }), dataHead]);
  const file = path.join(tmp, 'huge.wav');
  const mark = Buffer.alloc(4000);
  for (let i = 0; i < 1000; i++) mark.writeInt32LE(i + 1, i * 4);
  const fd = fs.openSync(file, 'w');
  fs.writeSync(fd, front);
  fs.ftruncateSync(fd, front.length + dataBytes);
  fs.writeSync(fd, mark, 0, mark.length, front.length + 1100000000 * 4);
  fs.closeSync(fd);
  await assert.rejects(extract(file, {}), /^WavError: Over 4 GB\. Import a shorter range\./); // fits the device's status line
  const r = await extract(file, { startFrame: 1100000000, endFrame: 1100001000 });
  assert.ok(dataOf(r.outputs[0].path).data.equals(mark));
  fs.unlinkSync(file);
});

test('command line split with --from and --to', () => {
  const { file } = writeWav({ channels: 2, bits: 16, rate: 1000, frames: 60000 });
  const cli = path.join(__dirname, '..', 'WaveLeaf', 'engine', 'cli.js');
  const run = (...args) => execFileSync(process.execPath, [cli, 'split', file, '--pairs', 'none', ...args], { encoding: 'utf8', stdio: 'pipe' });
  const paths = run('--from', '0:18', '--to', '47').trim().split('\n');
  assert.strictEqual(paths.length, 2);
  for (const p of paths) assert.strictEqual(inspect(p).frames, 29000);
  assert.throws(() => run('--from', '50', '--to', '47'), (e) => e.status === 1 && /range/i.test(e.stderr));
  assert.throws(() => run('--from', 'soon'), (e) => e.status === 2 && /time/i.test(e.stderr));
});

// ---------- silence ----------

test('the full check finds a short sound that the sampled read misses', async () => {
  const spec = { channels: 2, bits: 16, frames: 960000 };
  const { file } = writeWav(spec, { name: 'quiet.wav' });
  const info = inspect(file);
  const pcm = Buffer.alloc(info.data.size);
  pcm.writeInt16LE(16384, (9000 * 2 + 1) * 2); // channel 2, frame 9000, -6 dBFS
  const fd = fs.openSync(file, 'r+');
  fs.writeSync(fd, pcm, 0, pcm.length, info.data.offset);
  fs.closeSync(fd);

  assert.strictEqual(SILENT, 0.0001);
  const sampled = overview(file, 96, { fullScanLimit: 1000 });
  assert.strictEqual(sampled.approximate, true);
  assert.strictEqual(sampled.max[1], 0);
  const r = await scanChannels(info, [1, 2], { bins: 96 });
  assert.strictEqual(r.max[1], 0);
  assert.strictEqual(r.max[2], 0.5);
  assert.strictEqual(r.peaks[2][0], 0.5);
  assert.strictEqual(r.peaks[2][1], 0);
});

test('the full check agrees with overview on the channels it is given', async () => {
  const { file } = writeWav({ channels: 5, bits: 24, frames: 50000 });
  const whole = overview(file, 96);
  const r = await scanChannels(inspect(file), [2, 5], { bins: 96 });
  assert.deepStrictEqual(Object.keys(r.peaks), ['2', '5']);
  assert.deepStrictEqual(r.peaks[2], whole.peaks[1]);
  assert.deepStrictEqual(r.peaks[5], whole.peaks[4]);
  assert.strictEqual(r.max[5], whole.max[4]);
});

test('the full check lets other work run and stops when cancelled', async () => {
  const { file } = writeWav({ channels: 8, bits: 24, frames: 700000 }); // about four read blocks
  const signal = { cancelled: false };
  setImmediate(() => { signal.cancelled = true; });
  assert.strictEqual(await scanChannels(inspect(file), [1], { signal }), null);
});

test('a temporary preview is never longer than 30 seconds, and needs a start inside the recording', () => {
  const { file } = writeWav({ channels: 1, bits: 16, rate: 1000, frames: 40000 });
  const out = path.join(tmp, 'long-preview.wav');
  const r = preview(file, { left: 1, startFrame: 5000, frames: 35000, outPath: out });
  assert.strictEqual(r.frames, 30000);
  assert.strictEqual(r.seconds, 30);
  assert.throws(() => preview(file, { left: 1, startFrame: 40000, frames: 10, outPath: out }), /range/i);
});

// ---------- a disk that is full, or slow to say so ----------

// Runs `job` on a disk that answers each write as `answer(real, length)` says.
async function onDisk(answer, job) {
  const real = fs.writeSync;
  fs.writeSync = (fd, data, from = 0, length = data.length - from) => answer((n) => real(fd, data, from, n), length);
  try {
    return await job();
  } finally {
    fs.writeSync = real;
  }
}
const inParts = (write, length) => write(Math.ceil(length / 3));

test('a disk that takes a piece in parts still gets every byte', async () => {
  const spec = { channels: 4, bits: 24, frames: 5000 };
  const { file } = writeWav(spec);
  const options = { channels: [1, 2, 3, 4], pairs: [[3, 4]] };
  const whole = await extract(file, { ...options, outputDir: path.join(tmp, 'at once') });
  const parts = await onDisk(inParts, () => extract(file, { ...options, outputDir: path.join(tmp, 'in parts') }));
  assert.equal(parts.outputs.length, 3);
  parts.outputs.forEach((o, i) => assert.ok(fs.readFileSync(o.path).equals(fs.readFileSync(whole.outputs[i].path)), o.name));
});

test('a disk that fills up during the last piece is an error, and leaves nothing behind', async () => {
  const { file } = writeWav({ channels: 2, bits: 16, frames: 5000 });
  const outputDir = path.join(tmp, 'filling up');
  let full = false;
  // Seen on a full HFS+ disk: half is taken without a word, and only the next write fails.
  const filling = (write, length) => {
    if (full) throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
    if (length < 10000) return write(length);
    full = true;
    return write(length / 2);
  };
  await assert.rejects(onDisk(filling, () => extract(file, { outputDir, channels: [1] })), { code: 'ENOSPC' });
  assert.ok(!fs.existsSync(outputDir));
});

test('a disk that takes nothing at all is full', async () => {
  const { file } = writeWav({ channels: 2, bits: 16, frames: 5000 });
  await assert.rejects(onDisk((write, length) => (length < 10000 ? write(length) : 0), () => extract(file, { outputDir: path.join(tmp, 'nothing') })), { code: 'ENOSPC' });
});

test('a preview gets every byte too', async () => {
  const { file } = writeWav({ channels: 3, bits: 24, frames: 5000 });
  const options = { left: 1, right: 3, startFrame: 100, frames: 4000 };
  const whole = path.join(tmp, 'preview at once.wav'), parts = path.join(tmp, 'preview in parts.wav');
  preview(file, { ...options, outPath: whole });
  await onDisk(inParts, () => preview(file, { ...options, outPath: parts }));
  assert.ok(fs.readFileSync(parts).equals(fs.readFileSync(whole)));
});

// ---------- fine levels, for the window ----------

test('fine levels are the highest level in each fiftieth of a second', async () => {
  const spec = { channels: 5, bits: 24, frames: 100001 };
  const info = inspect(writeWav(spec).file);
  const fine = await readLevels(info, { perSecond: 50 });
  eq(fine.levels[1].length, Math.ceil(info.duration * 50));
  const bins = fine.levels[1].length;
  const r = await scanChannels(info, [1, 2, 3, 4, 5], { bins });
  for (const c of [1, 2, 3, 4, 5]) assert.deepEqual(fine.levels[c], r.peaks[c]);
  eq(fine.perSecond, bins / info.duration);
});
const eq = assert.strictEqual;
const openFiles = (file) => {
  try { return execFileSync('/usr/sbin/lsof', ['-a', '-p', String(process.pid), file], { encoding: 'utf8' }).split('\n').length - 2; } catch (_) { return 0; }
};

test('while it rests the file is closed, and afterwards nothing is missing', async () => {
  const { file } = writeWav({ channels: 32, bits: 24, frames: 200000 });
  const info = inspect(file), signal = { cancelled: false, resting: null };
  let wake;
  signal.resting = new Promise((resolve) => (wake = resolve));
  const reading = readLevels(info, { perSecond: 50, signal, blockBytes: 1 << 20 });
  await new Promise((resolve) => setTimeout(resolve, 60));
  eq(openFiles(file), 0);
  signal.resting = null;
  wake();
  const got = await reading;
  assert.deepEqual(got.levels, (await readLevels(info, { perSecond: 50 })).levels);
});

test('a cancelled read ends without a result, also while it rests', async () => {
  const info = inspect(writeWav({ channels: 32, bits: 24, frames: 200000 }).file);
  const signal = { cancelled: false };
  const reading = readLevels(info, { perSecond: 50, signal, blockBytes: 1 << 20 });
  signal.cancelled = true;
  eq(await reading, null);
  let wake;
  const other = { cancelled: false, resting: new Promise((resolve) => (wake = resolve)) };
  const second = readLevels(info, { perSecond: 50, signal: other });
  other.cancelled = true;
  wake();
  eq(await second, null);
});

test('bars take the highest level under them, on a scale of 48 dB', () => {
  const levels = Float32Array.from([0, 1, 0.5, 0.001, 0, 0.5]);
  assert.deepEqual(barsOf(levels, 1, 0, 6, 6), [0, 255, 223, 0, 0, 223]);
  assert.deepEqual(barsOf(levels, 1, 0, 6, 3), [255, 223, 223]);
  assert.deepEqual(barsOf(levels, 1, 1, 2, 4), [255, 255, 255, 255], 'closer than the levels are');
  assert.deepEqual(barsOf(levels, 1, 4, 8, 4), [0, 223, 0, 0], 'nothing after the end');
});

test('the strip shows where much is going on, from low to high', () => {
  const quiet = new Float32Array(4).fill(0.01), a = Float32Array.from([0, 1, 1, 0]), b = Float32Array.from([0, 1, 0, 0]);
  const strip = meanBars([a, b, quiet], 1, 4, 4);
  eq(strip.length, 4);
  assert.ok(strip[1] === 255 && strip[2] < strip[1] && strip[0] < strip[2] && strip[0] > 0);
  assert.deepEqual(meanBars([], 1, 4, 4), [0, 0, 0, 0]);
});
