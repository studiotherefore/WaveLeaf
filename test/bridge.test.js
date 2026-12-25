'use strict';
// Runs waveleaf.node.js against a stand-in for Max's max-api module.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'waveleaf-bridge-test-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const sent = [];
const handlers = {};
let onSend = () => {};
const maxApi = {
  outlet: async (...m) => { sent.push(m); onSend(m); },
  addHandler: (name, fn) => { handlers[name] = fn; },
};
const load = Module._load;
Module._load = (name, ...rest) => (name === 'max-api' ? maxApi : load(name, ...rest));
require('../WaveLeaf/waveleaf.node.js');
Module._load = load;

// A mono-per-channel 24-bit file that is silent except for `sounds`: [channel, frame].
function sparse(name, channels, bytes, sounds) {
  const block = channels * 3;
  const frames = Math.floor(bytes / block);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0, 'latin1');
  h.writeUInt32LE(36 + frames * block, 4);
  h.write('WAVEfmt ', 8, 'latin1');
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(48000, 24);
  h.writeUInt32LE(48000 * block, 28);
  h.writeUInt16LE(block, 32);
  h.writeUInt16LE(24, 34);
  h.write('data', 36, 'latin1');
  h.writeUInt32LE(frames * block, 40);
  const file = path.join(tmp, name);
  const fd = fs.openSync(file, 'w');
  fs.writeSync(fd, h);
  fs.ftruncateSync(fd, 44 + frames * block);
  for (const [channel, frame] of sounds) fs.writeSync(fd, Buffer.from([0, 0, 0x40]), 0, 3, 44 + frame * block + (channel - 1) * 3);
  fs.closeSync(fd);
  return file;
}
const named = (name) => sent.filter((m) => m[0] === name);
const until = (name) => new Promise((resolve) => { onSend = (m) => { if (m[0] === name) resolve(m); }; });
const BIG = 260 * 1024 * 1024;

test('quiet channels of a big recording are read in full before being called silent', async () => {
  sent.length = 0;
  // channel 1 is heard by the sampled read; channel 2 has one sound the samples miss
  const file = sparse('big.wav', 9, BIG, [[1, 0], [2, 50000]]);
  const done = until('wl_checked');
  await handlers.inspect(file);
  assert.deepStrictEqual(named('wl_waves_done'), [['wl_waves_done', 8]]);
  assert.deepStrictEqual(await done, ['wl_checked', 3, 4, 5, 6, 7, 8, 9]);
  const again = named('wl_wave').slice(9);
  assert.deepStrictEqual(again.map((m) => [m[1], m[2]]), [[2, 0.5]]);
});

test('a small recording needs no check', async () => {
  sent.length = 0;
  await handlers.inspect(sparse('small.wav', 2, 60000, [[1, 0]]));
  assert.deepStrictEqual(named('wl_waves_done'), [['wl_waves_done', 0]]);
  assert.strictEqual(named('wl_checked').length, 0);
});

test('loading another file stops the check of the first without a word', async () => {
  sent.length = 0;
  await handlers.inspect(path.join(tmp, 'big.wav'));
  await handlers.inspect(path.join(tmp, 'small.wav'));
  const count = sent.length;
  await new Promise((r) => setTimeout(r, 300));
  assert.strictEqual(sent.length, count);
  assert.strictEqual(named('wl_checked').length, 0);
});

test('levels of the first file do not arrive after the second is described', async () => {
  sent.length = 0;
  await Promise.all([handlers.inspect(path.join(tmp, 'big.wav')), handlers.inspect(path.join(tmp, 'small.wav'))]);
  const second = sent.lastIndexOf(named('wl_info')[1]);
  assert.strictEqual(sent.slice(second).filter((m) => m[0] === 'wl_wave').length, 2);
  assert.strictEqual(named('wl_waves_done').length, 1);
});

test('a check that cannot read the file ends without naming channels', async () => {
  sent.length = 0;
  const file = path.join(tmp, 'big.wav');
  const done = until('wl_checked');
  // the file goes away once the sampled read is over
  const previous = onSend;
  onSend = (m) => { if (m[0] === 'wl_waves_done') fs.unlinkSync(file); previous(m); };
  await handlers.inspect(file);
  assert.deepStrictEqual(await done, ['wl_checked']);
  onSend = () => {};
});

test('a temporary preview is made for the asked stretch', async () => {
  sent.length = 0;
  await handlers.inspect(path.join(tmp, 'small.wav')); // 2 channels, 10000 frames
  assert.strictEqual(JSON.parse(decodeURIComponent(named('wl_info')[0][1])).playPath, path.join(tmp, 'small.wav'));
  await handlers.preview(2, 0, 0.05, 0.15);
  const [, channel, start, seconds, file] = named('wl_preview')[0];
  assert.deepStrictEqual([channel, start, seconds], [2, 0.05, 0.1]);
  assert.ok(fs.existsSync(file));
});

test('a recording that has gone is named in the error, for listening and for importing', async () => {
  sent.length = 0;
  await handlers.inspect(path.join(tmp, 'small.wav'));
  fs.renameSync(path.join(tmp, 'small.wav'), path.join(tmp, 'moved.wav'));
  await handlers.preview(1, 0, 0, 0.1);
  await handlers.extract(encodeURIComponent(JSON.stringify({ path: path.join(tmp, 'small.wav'), channels: [1], pairs: [], names: {} })));
  assert.deepStrictEqual(named('wl_error'), [['wl_error', 'Cannot find small.wav.'], ['wl_error', 'Cannot find small.wav.']]);
});

test('an import of a range writes just those frames', async () => {
  sent.length = 0;
  const file = path.join(tmp, 'moved.wav'); // 10000 frames at 48 kHz
  const run = (range) => handlers.extract(encodeURIComponent(JSON.stringify({ path: file, channels: [1], pairs: [], names: {}, range })));
  await run({ start: 0.05, end: 0.1 });
  await run({ start: 0.15, end: 10000 / 48000 + 0.0004 });
  assert.deepStrictEqual(named('wl_error'), []);
  const durations = named('wl_done').map((m) => JSON.parse(decodeURIComponent(m[1])).duration);
  assert.deepStrictEqual(durations, [2400 / 48000, 2800 / 48000]);
  handlers.finished();
});

test('a file that cannot be read leaves the one on screen as it was', async () => {
  sent.length = 0;
  const big = sparse('big2.wav', 40, BIG, [[1, 0]]);
  const bad = path.join(tmp, 'notes.txt');
  fs.writeFileSync(bad, 'not audio, but long enough to be looked at as a file header');
  const done = until('wl_checked');
  await handlers.inspect(big);
  await handlers.inspect(bad);
  assert.strictEqual(named('wl_error').length, 1);
  assert.strictEqual((await done).length, 1 + 31); // channels 2 to 32: none beyond the list
  assert.strictEqual(named('wl_wave').length, 32);
  sent.length = 0;
  await handlers.resend();
  assert.strictEqual(JSON.parse(decodeURIComponent(named('wl_info')[0][1])).fileName, 'big2.wav');
});

test('files dropped during an import are ignored until it is over', async () => {
  sent.length = 0;
  const file = path.join(tmp, 'moved.wav');
  await handlers.extract(encodeURIComponent(JSON.stringify({ path: file, channels: [1], pairs: [], names: {} })));
  assert.strictEqual(named('wl_done').length, 1); // split, and now being placed in Live
  await handlers.inspect(file);
  assert.strictEqual(named('wl_info').length, 0);
  handlers.finished();
  await handlers.inspect(file);
  assert.strictEqual(named('wl_info').length, 1);
});

test('a failed import does not block the next file', async () => {
  sent.length = 0;
  await handlers.extract(encodeURIComponent(JSON.stringify({ path: path.join(tmp, 'nowhere.wav'), channels: [1], pairs: [], names: {} })));
  await handlers.inspect(path.join(tmp, 'moved.wav'));
  assert.strictEqual(named('wl_info').length, 1);
});

test('a full disk is said in plain words, and does not block the next import', async () => {
  const file = sparse('full disk.wav', 2, 60000, [[1, 0]]);
  await handlers.inspect(file);
  sent.length = 0;
  const real = fs.writeSync;
  fs.writeSync = () => { throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' }); };
  const plan = encodeURIComponent(JSON.stringify({ path: file, channels: [1, 2], pairs: [], names: {} }));
  try {
    await handlers.extract(plan);
  } finally {
    fs.writeSync = real;
  }
  assert.deepStrictEqual(named('wl_error'), [['wl_error', 'The disk is full.']]);
  await handlers.extract(plan);
  assert.strictEqual(named('wl_done').length, 1);
  await handlers.finished();
});

// ---------- the window's levels ----------

const settled = () => new Promise((resolve) => setTimeout(resolve, 40));
const lane = (ask, ch) => sent.filter((m) => m[0] === 'wl_lane' && m[1] === ask && m[2] === ch).map((m) => m.slice(3))[0];

test('a stretch is answered at once from the coarse levels, and finely after the read', async () => {
  const file = sparse('fine.wav', 3, 48000 * 9 * 20, [[2, 48000 * 10 + 100]]); // 20 seconds, one click at 10 s
  await handlers.inspect(file);
  sent.length = 0;
  await handlers.lanes(1, 9, 11, 200, 1, 2);
  assert.strictEqual(lane(1, 1).length, 200);
  assert.ok(lane(1, 2).filter(Boolean).length >= 8, 'coarse: a fifth of the 2 seconds or so');
  const ready = until('wl_fine');
  handlers.window(1);
  assert.deepStrictEqual(await ready, ['wl_fine', 0]);
  assert.deepStrictEqual(await until('wl_fine'), ['wl_fine', 1]);
  await handlers.lanes(2, 9, 11, 200, 1, 2);
  assert.deepStrictEqual(lane(2, 2).map((v, i) => (v ? i : -1)).filter((i) => i >= 0), [100, 101], 'finely: one fiftieth of a second');
  await handlers.strip(3, 100);
  const strip = named('wl_strip').pop();
  assert.deepStrictEqual([strip[1], strip.length], [3, 102]);
  handlers.window(0);
});

test('opened again for the same recording it is ready without a read', async () => {
  sent.length = 0;
  handlers.window(1);
  await settled();
  assert.deepStrictEqual(named('wl_fine'), [['wl_fine', 1]]);
  handlers.window(0);
});

test('the read rests during listening, and ends with the window', async () => {
  const file = sparse('rest.wav', 32, 60 * 1024 * 1024, [[1, 0]]);
  await handlers.inspect(file);
  sent.length = 0;
  handlers.window(1);
  handlers.rest(1);
  await settled();
  assert.deepStrictEqual(named('wl_fine'), [['wl_fine', 0]]);
  const ready = until('wl_fine');
  handlers.rest(0);
  assert.deepStrictEqual(await ready, ['wl_fine', 1]);
  handlers.window(0);
  await handlers.inspect(sparse('rest 2.wav', 32, 60 * 1024 * 1024, [[1, 0]]));
  sent.length = 0;
  handlers.window(1);
  handlers.window(0);
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.deepStrictEqual(named('wl_fine'), [['wl_fine', 0]], 'no result after closing');
});

test('another recording in an open window is read in its turn', async () => {
  handlers.window(1);
  const done = new Promise((resolve) => { onSend = (m) => { if (m[0] === 'wl_fine' && m[1] === 1) resolve(); }; });
  sent.length = 0;
  await handlers.inspect(sparse('next.wav', 2, 48000 * 6 * 5, [[1, 48000]]));
  await done;
  await handlers.lanes(9, 0, 5, 50, 1);
  assert.deepStrictEqual(lane(9, 1).map((v, i) => (v ? i : -1)).filter((i) => i >= 0), [10]);
  handlers.window(0);
});

test('levels that cannot be read do not leave the window waiting', async () => {
  handlers.window(1);
  sent.length = 0;
  const file = sparse('unreadable.wav', 2, 60000, [[1, 0]]), real = fs.readSync;
  let calls = 0;
  fs.readSync = (fd, buf, ...rest) => { if (buf.length > 100000 && ++calls) throw new Error('read error'); return real(fd, buf, ...rest); };
  try {
    await handlers.inspect(file);
    await settled();
  } finally {
    fs.readSync = real;
  }
  assert.ok(calls);
  assert.deepStrictEqual(named('wl_fine').pop(), ['wl_fine', 1]);
  handlers.window(0);
});
