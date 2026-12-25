'use strict';
// The download: unpacks to one folder that holds everything the device needs, and nothing of ours.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { build } = require('../tools/build-release.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'waveleaf release test ')); // with spaces, like the User Library
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const zip = build(tmp);
execFileSync('/usr/bin/unzip', ['-q', zip, '-d', path.join(tmp, 'unpacked')]);
const top = path.join(tmp, 'unpacked');
const all = fs.readdirSync(top, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.relative(top, path.join(f.parentPath, f.name))).sort();

test('it is named after its version and holds one folder, WaveLeaf, with only these files', () => {
  assert.match(path.basename(zip), /^WaveLeaf-\d+\.\d+\.\d+\.zip$/);
  assert.deepStrictEqual(all, ['Install.txt', 'LICENSE', 'WaveLeaf.amxd', 'engine/cli.js', 'engine/extract.js', 'engine/levels.js', 'engine/overview.js', 'engine/preview.js', 'engine/wav.js',
    'waveleaf.draw.js', 'waveleaf.logic.js', 'waveleaf.node.js', 'waveleaf.ui.js', 'waveleaf.window.js'].map((f) => 'WaveLeaf/' + f));
});

test('every script the device and its scripts ask for is there', () => {
  const dir = path.join(top, 'WaveLeaf'), seen = new Set();
  const visit = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    assert.ok(fs.existsSync(file), path.relative(dir, file));
    for (const m of fs.readFileSync(file, 'utf8').matchAll(/(?:require|include)\(['"]([^'"]+)['"]\)/g)) {
      if (m[1].startsWith('.')) visit(path.join(path.dirname(file), m[1].replace(/(\.js)?$/, '.js')));
      else if (m[1].endsWith('.js')) visit(path.join(dir, m[1]));
    }
  };
  const { patcher } = JSON.parse(fs.readFileSync(path.join(dir, 'WaveLeaf.amxd')).subarray(32));
  const all = [...patcher.boxes, ...patcher.boxes.flatMap((b) => (b.box.patcher ? b.box.patcher.boxes : []))];
  const used = all.map((b) => b.box.filename || (b.box.textfile || {}).filename).filter(Boolean);
  assert.deepStrictEqual(used.sort(), ['waveleaf.node.js', 'waveleaf.ui.js', 'waveleaf.window.js']);
  used.forEach((f) => visit(path.join(dir, f)));
  assert.ok(seen.has(path.join(dir, 'waveleaf.logic.js')));
});

test('the unpacked copy splits a recording into the same files as this one', () => {
  const n = 480, data = Buffer.alloc(n * 3 * 2), h = Buffer.alloc(44);
  for (let i = 0; i < n * 3; i++) data.writeInt16LE((i * 37) % 9000, i * 2);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(3, 22);
  h.writeUInt32LE(48000, 24); h.writeUInt32LE(48000 * 6, 28); h.writeUInt16LE(6, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(data.length, 40);
  const split = (name, cli) => {
    const dir = path.join(tmp, name); fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'take.wav'), Buffer.concat([h, data]));
    execFileSync(process.execPath, [cli, 'split', path.join(dir, 'take.wav'), '--pairs', '1-2']);
    const out = path.join(dir, 'take (WaveLeaf)');
    return fs.readdirSync(out).sort().map((f) => [f, fs.readFileSync(path.join(out, f)).toString('base64')]);
  };
  const ours = split('ours', path.join(__dirname, '..', 'WaveLeaf', 'engine', 'cli.js'));
  assert.strictEqual(ours.length, 2);
  assert.deepStrictEqual(split('theirs', path.join(top, 'WaveLeaf', 'engine', 'cli.js')), ours);
});
