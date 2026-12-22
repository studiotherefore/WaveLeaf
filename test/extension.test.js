'use strict';
// Runs the built extension bundle against a fake Live extension host.
// Build first: node tools/build-extension.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'waveleaf-ext-test-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

function chunk(id, body) {
  const h = Buffer.alloc(8);
  h.write(id, 0, 'latin1');
  h.writeUInt32LE(body.length, 4);
  return Buffer.concat([h, body, Buffer.alloc(body.length % 2)]);
}

function fixture(name, names) {
  const channels = names.length;
  const frames = 480;
  const fmt = Buffer.alloc(16);
  fmt.writeUInt16LE(1, 0);
  fmt.writeUInt16LE(channels, 2);
  fmt.writeUInt32LE(48000, 4);
  fmt.writeUInt32LE(48000 * 3 * channels, 8);
  fmt.writeUInt16LE(3 * channels, 12);
  fmt.writeUInt16LE(24, 14);
  const pcm = Buffer.alloc(frames * channels * 3);
  for (let i = 0; i < pcm.length; i++) pcm[i] = (i * 13 + 5) & 0xff;
  const tracks = names.map((n, i) => '<TRACK><CHANNEL_INDEX>' + (i + 1) + '</CHANNEL_INDEX><INTERLEAVE_INDEX>' + (i + 1) + '</INTERLEAVE_INDEX><NAME>' + n + '</NAME></TRACK>').join('');
  const ixml = Buffer.from('<BWFXML><TRACK_LIST>' + tracks + '</TRACK_LIST></BWFXML>', 'utf8');
  const body = Buffer.concat([Buffer.from('WAVE', 'latin1'), chunk('fmt ', fmt), chunk('iXML', ixml), chunk('data', pcm)]);
  const head = Buffer.alloc(8);
  head.write('RIFF', 0, 'latin1');
  head.writeUInt32LE(body.length, 4);
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'Take 7.wav');
  fs.writeFileSync(file, Buffer.concat([head, body]));
  return file;
}

function fakeHost({ reply, importFails = false }) {
  const log = { tracks: [], dialogs: [], menu: [], progress: [], commands: {} };
  let next = 1;
  let inTransaction = false;
  const mustTransact = () => assert.ok(inTransaction, 'Set was changed outside a transaction');
  const project = path.join(tmp, 'project-' + Math.random().toString(36).slice(2));
  const host = {
    commands: { registerCommand: (id, fn) => { log.commands[id] = fn; } },
    environment: { tempDirectory: path.join(tmp, 'live-temp') },
    resources: {
      importIntoProject(file, resolve, reject) {
        if (importFails) return reject(new Error('Set is not saved'));
        fs.mkdirSync(project, { recursive: true });
        const target = path.join(project, path.basename(file));
        fs.copyFileSync(file, target);
        resolve(target);
      },
    },
    ui: {
      registerContextMenuAction: (target, label, command, cb) => { log.menu.push({ target, label, command }); cb(() => {}); },
      showModalDialog(url, w, h, resolve) {
        const html = decodeURIComponent(url.replace('data:text/html,', ''));
        log.dialogs.push(html);
        resolve(html.includes('id="go"') ? reply : 'OK');
      },
      showProgressDialog(state, ready) {
        ready({ update: (s, done) => { log.progress.push(s); done(); }, close: (done) => done() });
      },
    },
    dataModel: {
      withinTransaction(fn) { inTransaction = true; try { return fn(); } finally { inTransaction = false; } },
      getRoot: () => ({ id: 'root' }),
      rootGetSong: () => ({ id: 'song' }),
      songCreateAudioTrack(song, resolve) { mustTransact(); const t = { id: next++, name: '', clips: [] }; log.tracks.push(t); resolve(t); },
      trackSetName(track, name) { mustTransact(); track.name = name; },
      trackCreateAudioClip(track, options, resolve, reject) {
        mustTransact();
        if (!fs.existsSync(options.filePath)) return reject(new Error('file missing: ' + options.filePath));
        const clip = Object.assign({ id: next++, bytes: fs.statSync(options.filePath).size }, options);
        track.clips.push(clip);
        resolve(clip);
      },
      audioclipGetWarping: (clip) => clip.isWarped,
      audioclipSetWarping(clip, v) { mustTransact(); clip.isWarped = v; },
    },
  };
  return { log, entry: { initializeExtensionHost: (o) => { assert.strictEqual(o.apiVersion, '1.0.0'); return host; } } };
}

const bundle = path.join(__dirname, '..', 'extension', 'dist', 'extension.js');

async function runCommand(setup, file) {
  delete require.cache[bundle];
  const ext = require(bundle);
  const { log, entry } = fakeHost(setup);
  process.env.WAVELEAF_TEST_FILE = file;
  ext.activate(entry);
  assert.deepStrictEqual(log.menu.map((m) => m.target), ['AudioTrack', 'MidiTrack', 'Scene']);
  const id = log.menu[0].command;
  log.commands[id]();
  // the command is fire-and-forget; wait for it to settle
  for (let i = 0; i < 200 && !(log.done = log.progress.some((p) => p.progress === 100)); i++) await new Promise((r) => setTimeout(r, 10));
  await new Promise((r) => setTimeout(r, 50));
  return log;
}

test('imports chosen channels as named, unwarped tracks at the start', async () => {
  const file = fixture('a', ['MixL', 'MixR', 'Boom', 'Lav']);
  const reply = JSON.stringify({ channels: [1, 2, 3], pairs: [{ left: 1, right: 2 }], names: { 1: 'Mix', 3: 'Boom Mic' } });
  const log = await runCommand({ reply }, file);
  assert.ok(log.done);
  assert.deepStrictEqual(log.tracks.map((t) => t.name), ['Mix', 'Boom Mic']);
  for (const t of log.tracks) {
    assert.strictEqual(t.clips.length, 1);
    assert.strictEqual(t.clips[0].startTime, 0);
    assert.strictEqual(t.clips[0].isWarped, false);
  }
  assert.ok(log.tracks[0].clips[0].bytes > log.tracks[1].clips[0].bytes, 'stereo file should be larger than mono');
  assert.ok(log.dialogs[0].includes('Take 7.wav') && log.dialogs[0].includes('MixL'));
  assert.strictEqual(log.dialogs.length, 1, 'no extra dialog on success');
  const work = path.join(tmp, 'live-temp', 'waveleaf-import');
  assert.deepStrictEqual(fs.existsSync(work) ? fs.readdirSync(work) : [], [], 'temporary files were left behind');
  assert.ok(!fs.existsSync(path.join(path.dirname(file), 'Take 7 (WaveLeaf)')));
});

test('keeps files beside the source when Live cannot copy them into the project', async () => {
  const file = fixture('b', ['A', 'B', 'C']);
  const reply = JSON.stringify({ channels: [1, 2, 3], pairs: [], names: {} });
  const log = await runCommand({ reply, importFails: true }, file);
  assert.strictEqual(log.tracks.length, 3);
  const kept = path.join(path.dirname(file), 'Take 7 (WaveLeaf)');
  assert.strictEqual(fs.readdirSync(kept).length, 3);
  for (const t of log.tracks) assert.ok(t.clips[0].filePath.startsWith(kept));
  assert.strictEqual(log.dialogs.length, 2, 'tells the user where the files went');
});

test('cancelling the chooser changes nothing', async () => {
  const file = fixture('c', ['A', 'B', 'C']);
  const log = await runCommand({ reply: 'CANCEL' }, file);
  assert.strictEqual(log.tracks.length, 0);
  assert.strictEqual(log.progress.length, 0);
});

test('an unsupported file gets a clear message', async () => {
  const file = path.join(tmp, 'notes.wav');
  fs.writeFileSync(file, 'this is not audio at all');
  const log = await runCommand({ reply: 'CANCEL' }, file);
  assert.strictEqual(log.tracks.length, 0);
  assert.ok(log.dialogs[0].includes('Cannot import this file') && log.dialogs[0].includes('Not a WAV'));
});

test('channels are not called silent when the levels were only sampled', () => {
  const { chooserHtml } = require('../extension/src/dialog');
  const info = {
    fileName: 'Take 7.wav', duration: 10, suggestedPairs: [], warnings: [],
    format: { channels: 2, bitsPerSample: 24, sampleRate: 48000, isFloat: false },
    channels: [{ index: 1, name: 'Boom' }, { index: 2, name: 'Lav' }],
  };
  const levels = { bins: 1, max: [0.5, 0], peaks: [new Float32Array([0.5]), new Float32Array([0])] };
  const silentCount = (approximate) => (chooserHtml(info, { ...levels, approximate }).match(/"silent":true/g) || []).length;
  assert.strictEqual(silentCount(false), 1);
  assert.strictEqual(silentCount(true), 0);
  assert.strictEqual((chooserHtml(info, { ...levels, approximate: true }).match(/"quiet":true/g) || []).length, 1);
  assert.strictEqual((chooserHtml(info, { ...levels, approximate: false }).match(/"quiet":true/g) || []).length, 0);
});
