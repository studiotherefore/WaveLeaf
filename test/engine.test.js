'use strict';
// Run with: node --test WaveLeaf/test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { inspect } = require('../WaveLeaf/engine/wav');
const { extract } = require('../WaveLeaf/engine/extract');
const { overview } = require('../WaveLeaf/engine/overview');
const { preview } = require('../WaveLeaf/engine/preview');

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
    const a = preview(file, { left: 2, right: 3, startFraction: 0.25, seconds: 0.25, outPath: out });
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
    const b = preview(file, { left: 1, startFraction: 0.99, seconds: 30, outPath: out });
    assert.strictEqual(b.startFrame, 47520);
    assert.strictEqual(b.frames, 480);
    got = dataOf(out);
    assert.ok(got.data.equals(channelBytes(pcm, spec, [1, 1]).subarray(47520 * bps * 2)));

    assert.throws(() => preview(file, { left: spec.channels + 1, outPath: out }), /does not exist/);
    assert.strictEqual(sha(file), before, 'source file was modified');
  }
});
