'use strict';
// Packs the device for download: release/WaveLeaf-<version>.zip, with one folder, WaveLeaf, to put in the User Library.
// The version is the one in extension/manifest.json. Run: node tools/build-release.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const { version } = require('../extension/manifest.json');
// Named one by one, so that nothing else that lies in the folder is ever published.
const FILES = ['WaveLeaf.amxd', 'waveleaf.ui.js', 'waveleaf.logic.js', 'waveleaf.draw.js', 'waveleaf.window.js', 'waveleaf.node.js', 'engine/cli.js', 'engine/extract.js', 'engine/levels.js', 'engine/overview.js', 'engine/preview.js', 'engine/wav.js'];
const INSTALL = `WaveLeaf ${version}
Imports multichannel WAV recordings into Ableton Live as separate, aligned tracks.

Install
1. Move this whole WaveLeaf folder into your User Library, for example into
   Music > Ableton > User Library > Presets > Audio Effects > Max Audio Effect.
   Keep the files together: the device needs the ones beside it.
2. In Live's browser, open Max for Live, find WaveLeaf and drag it onto a track.
3. Drop a multichannel WAV on the box at its left, then click Import.

Needs Live 12 Suite, or Live 12 Standard with Max for Live.
Made and tested on one Mac with Apple Silicon and Live 12.4.17. Not tested on Windows.

Guide, source and problems: https://github.com/studiotherefore/WaveLeaf
Free and open source (MIT) from Studio Therefore.
`;

function build(dir) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'waveleaf-release-')), folder = path.join(work, 'WaveLeaf');
  try {
    fs.mkdirSync(path.join(folder, 'engine'), { recursive: true });
    for (const f of FILES) fs.copyFileSync(path.join(ROOT, 'WaveLeaf', f), path.join(folder, f));
    fs.copyFileSync(path.join(ROOT, 'LICENSE'), path.join(folder, 'LICENSE'));
    fs.writeFileSync(path.join(folder, 'Install.txt'), INSTALL);
    fs.mkdirSync(dir, { recursive: true });
    const zip = path.join(path.resolve(dir), `WaveLeaf-${version}.zip`);
    fs.rmSync(zip, { force: true });
    execFileSync('/usr/bin/zip', ['-q', '-X', '-r', zip, 'WaveLeaf'], { cwd: work });
    return zip;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}
module.exports = { build };

if (require.main === module) {
  const zip = build(path.join(ROOT, 'release'));
  console.log(`Wrote ${path.relative(ROOT, zip)} (${fs.statSync(zip).size} bytes)`);
}
