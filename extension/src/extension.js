'use strict';
// WaveLeaf as an Ableton Live Extension: right-click a track, choose
// "Import multichannel WAV…", pick a file, choose channels, done.
//
// This talks to Live's extension host object directly (API version 1.0.0)
// rather than through Ableton's SDK package, which is only distributed to
// beta-programme members. Swap `host.js`-style calls below for the SDK's
// wrappers once it is available.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { inspect } = require('../../WaveLeaf/engine/wav');
const { extract, sanitize } = require('../../WaveLeaf/engine/extract');
const { overview } = require('../../WaveLeaf/engine/overview');
const { chooserHtml, messageHtml } = require('./dialog');

const TAG = '[waveleaf]';
const COMMAND = 'waveleaf.importMultichannelWav';
const MENU_LABEL = 'Import multichannel WAV\u2026';
const MENU_TARGETS = ['AudioTrack', 'MidiTrack', 'Scene'];

// ---------- thin promise wrappers over the host ----------

function showDialog(host, html, width, height) {
  return new Promise((resolve, reject) => {
    host.ui.showModalDialog('data:text/html,' + encodeURIComponent(html), width, height, resolve, reject);
  });
}

async function showMessage(host, title, lines) {
  try {
    await showDialog(host, messageHtml(title, [].concat(lines)), 460, 240);
  } catch (e) {
    console.warn(TAG, 'could not show dialog', e);
  }
}

function withProgress(host, title, work) {
  const signal = { cancelled: false };
  return new Promise((resolve, reject) => {
    host.ui.showProgressDialog(
      { text: title, progress: 0 },
      ({ update, close }) => {
        const report = (text, progress) => new Promise((done) => update({ text, progress }, done));
        const finish = () => new Promise((done) => close(done));
        work(report, signal).then(
          (value) => finish().then(() => resolve(value)),
          (error) => finish().then(() => reject(error))
        );
      },
      () => {
        signal.cancelled = true;
      }
    );
  });
}

// Every change to the Set goes through a transaction.
function transact(host, fn, ...args) {
  const dm = host.dataModel;
  return new Promise((resolve, reject) => {
    dm.withinTransaction(() => fn.call(dm, ...args, resolve, reject));
  });
}

function importIntoProject(host, file) {
  return new Promise((resolve, reject) => host.resources.importIntoProject(file, resolve, reject));
}

// ---------- file picker (the host has none, so use the system's) ----------

function chooseFile() {
  if (process.env.WAVELEAF_TEST_FILE) return Promise.resolve(process.env.WAVELEAF_TEST_FILE);
  return new Promise((resolve, reject) => {
    if (process.platform === 'darwin') {
      const script = 'activate\nPOSIX path of (choose file with prompt "Choose a multichannel WAV to import" of type {"wav", "wave", "bwf", "com.microsoft.waveform-audio"})';
      execFile('/usr/bin/osascript', ['-e', script], (err, stdout, stderr) => {
        if (err) return /-128|cancel/i.test(String(stderr)) ? resolve(null) : reject(new Error('Could not open the file chooser: ' + String(stderr || err.message).trim()));
        resolve(stdout.replace(/\r?\n$/, '') || null);
      });
    } else if (process.platform === 'win32') {
      const script = "Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.OpenFileDialog; $d.Filter = 'WAV files|*.wav;*.bwf|All files|*.*'; if ($d.ShowDialog() -eq 'OK') { [Console]::Out.Write($d.FileName) }";
      execFile('powershell.exe', ['-NoProfile', '-STA', '-Command', script], (err, stdout) => {
        if (err) return reject(new Error('Could not open the file chooser: ' + err.message));
        resolve(stdout.trim() || null);
      });
    } else {
      reject(new Error('No file chooser is available on this platform.'));
    }
  });
}

// ---------- the import ----------

function workDirectory(host) {
  const env = host.environment || {};
  const base = env.tempDirectory || env.storageDirectory || os.tmpdir();
  return path.join(base, 'waveleaf-import', String(Date.now()));
}

// Used when Live will not copy a file into the project (e.g. unsaved Set):
// keep the file somewhere permanent, beside the source recording.
function keepBesideSource(sourcePath, tempFile) {
  const parsed = path.parse(sourcePath);
  const dir = path.join(parsed.dir, sanitize(parsed.name) + ' (WaveLeaf)');
  fs.mkdirSync(dir, { recursive: true });
  const ext = path.extname(tempFile);
  const stem = path.basename(tempFile, ext);
  let target = path.join(dir, stem + ext);
  for (let n = 2; fs.existsSync(target); n++) target = path.join(dir, stem + ' (' + n + ')' + ext);
  fs.copyFileSync(tempFile, target, fs.constants.COPYFILE_EXCL);
  return target;
}

async function run(host) {
  const file = await chooseFile();
  if (!file) return;

  let info;
  try {
    info = inspect(file);
  } catch (e) {
    if (e && e.name === 'WavError') return showMessage(host, 'Cannot import this file', e.message);
    throw e;
  }

  let levels = null;
  try {
    levels = overview(info, 96);
  } catch (e) {
    console.warn(TAG, 'could not read levels', e);
  }
  const height = Math.min(660, 112 + info.channels.length * 28);
  const reply = await showDialog(host, chooserHtml(info, levels), 720, Math.max(260, height));
  if (!reply || reply === 'CANCEL') return;
  let plan;
  try {
    plan = JSON.parse(reply);
  } catch (e) {
    return;
  }

  const dm = host.dataModel;
  const song = dm.rootGetSong(dm.getRoot());
  const workDir = workDirectory(host);
  const problems = [];
  let imported = 0;
  let keptBesideSource = '';
  let cancelled = false;

  await withProgress(host, 'Splitting ' + info.fileName + '\u2026', async (report, signal) => {
    let result;
    try {
      result = await extract(file, {
        outputDir: workDir,
        channels: plan.channels,
        pairs: (plan.pairs || []).map((p) => [p.left, p.right]),
        names: plan.names || {},
        signal,
        onProgress: (p) => report('Splitting ' + info.fileName + '\u2026', Math.round(p * 60)),
      });
    } catch (e) {
      if (signal.cancelled) {
        cancelled = true;
        return;
      }
      throw e;
    }

    const total = result.outputs.length;
    for (let i = 0; i < total; i++) {
      if (signal.cancelled) {
        cancelled = true;
        break;
      }
      const out = result.outputs[i];
      await report('Importing ' + out.name + ' (' + (i + 1) + ' of ' + total + ')\u2026', 60 + Math.round((40 * i) / total));
      try {
        let clipFile;
        try {
          clipFile = await importIntoProject(host, out.path);
        } catch (e) {
          console.warn(TAG, 'importIntoProject failed, keeping file beside the source:', e);
          clipFile = keepBesideSource(file, out.path);
          keptBesideSource = path.dirname(clipFile);
        }
        const track = await transact(host, dm.songCreateAudioTrack, song);
        try {
          dm.withinTransaction(() => dm.trackSetName(track, out.name));
        } catch (e) {
          console.warn(TAG, 'could not name track', e);
        }
        const clip = await transact(host, dm.trackCreateAudioClip, track, { filePath: clipFile, startTime: 0, isWarped: false });
        try {
          if (dm.audioclipGetWarping(clip)) dm.withinTransaction(() => dm.audioclipSetWarping(clip, false));
        } catch (e) {
          console.warn(TAG, 'could not check Warp', e);
        }
        imported++;
      } catch (e) {
        problems.push(out.name + ': ' + String((e && e.message) || e));
        console.error(TAG, 'failed to import', out.name, e);
      }
    }
    await report('Done', 100);
  });

  try {
    fs.rmSync(workDir, { recursive: true, force: true });
  } catch (e) {
    console.warn(TAG, 'could not remove', workDir, e);
  }

  if (problems.length) {
    await showMessage(host, imported + ' imported, ' + problems.length + ' failed', problems);
  } else if (cancelled) {
    await showMessage(host, 'Import cancelled', imported ? imported + ' track(s) were already created; use Undo to remove them.' : 'Nothing was imported.');
  } else if (keptBesideSource) {
    await showMessage(host, 'Imported ' + imported + ' track(s)', ['Live could not copy the audio into the project (is the Set saved?), so the split files were kept here:', keptBesideSource]);
  }
}

function activate(entry) {
  const host = entry.initializeExtensionHost({ apiVersion: '1.0.0' });
  host.commands.registerCommand(COMMAND, () => {
    run(host).catch((e) => {
      console.error(TAG, e);
      showMessage(host, 'Something went wrong', String((e && e.message) || e));
    });
  });
  for (const target of MENU_TARGETS) {
    try {
      host.ui.registerContextMenuAction(target, MENU_LABEL, COMMAND, () => {});
    } catch (e) {
      console.warn(TAG, 'could not add menu item for', target, e);
    }
  }
  console.log(TAG, 'ready: right-click a track and choose "' + MENU_LABEL + '"');
}

module.exports = { activate, run };
