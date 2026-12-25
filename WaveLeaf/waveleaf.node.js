'use strict';
// WaveLeaf: Node for Max bridge between the device UI and the extraction engine.
const fs = require('fs');
const maxApi = require('max-api');
const { inspect } = require('./engine/wav');
const { extract, defaultOutputDir } = require('./engine/extract');
const { overview, scanChannels, SILENT } = require('./engine/overview');
const { preview } = require('./engine/preview');
const { readLevels, barsOf, meanBars, drawn } = require('./engine/levels');
const os = require('os');
const path = require('path');

let job = null;
const WAVE_BINS = 192; // more than there is room to draw, for the widest waveforms
const MAX_CHANNELS = 32; // as many as the interface lists
let loads = 0;           // counts files loaded, so late results of an earlier one can be dropped
let busy = false;        // from the start of an import until its last clip is placed
let lastFile = '';       // the recording on screen
let check = null;        // the running silence check: { cancelled }
// For the window: levels to zoom into. Before they are read, it gets the coarse ones.
const FINE_PER_SECOND = 50;
let shown = null;        // the recording on screen: { load, info, coarse, fine }, both { perSecond, levels: { [channel]: levels } }
let windowOpen = false;
let listening = false;   // told by the interface while the window is open
let reading = null;      // the running read: { cancelled, resting }
let wake = null;         // ends its rest

function bootVolumeName() {
  try {
    for (const name of fs.readdirSync('/Volumes')) {
      try {
        if (fs.realpathSync('/Volumes/' + name) === '/') return name;
      } catch (_) {}
    }
  } catch (_) {}
  return '';
}
const bootVolume = bootVolumeName();

// Max hands over paths as "Volume Name:/path/to/file".
function toPosix(p) {
  p = String(p);
  const m = /^([^\/:]+):(\/.*)$/.exec(p);
  if (!m) return p;
  if (!bootVolume || m[1] === bootVolume) return m[2];
  return '/Volumes/' + m[1] + m[2];
}

function toMaxPath(p) {
  const m = /^\/Volumes\/([^\/]+)(\/.*)$/.exec(p);
  if (m) return m[1] + ':' + m[2];
  return bootVolume ? bootVolume + ':' + p : p;
}

// source: the recording that was being read, named in the message if it has gone.
function fail(e, source) {
  if (source && !fs.existsSync(source)) {
    maxApi.outlet('wl_error', 'Cannot find ' + path.basename(source) + '.');
    return;
  }
  if (e && e.code === 'ENOSPC') {
    maxApi.outlet('wl_error', 'The disk is full.');
    return;
  }
  maxApi.outlet('wl_error', e && e.name === 'WavError' ? e.message : 'Unexpected error: ' + (e && e.stack ? e.stack.split('\n').slice(0, 2).join(' ') : e));
}

// Waveform message for one channel: number, peak (linear), then WAVE_BINS levels from
// 0 to 255 on a 48 dB scale.
function sendWave(channel, peak, peaks) {
  return maxApi.outlet('wl_wave', channel, peak, ...Array.from(peaks, drawn));
}

// Reads quiet-looking channels in full, corrects those that do have sound, and names the
// silent ones. Says nothing if another file has been loaded meanwhile.
async function checkQuiet(info, channels, load) {
  const signal = { cancelled: false };
  check = signal;
  const silent = [];
  try {
    const r = await scanChannels(info, channels, { bins: WAVE_BINS, signal });
    if (!r) return;
    for (const c of channels) {
      if (load !== loads) return;
      if (r.max[c] < SILENT) silent.push(c);
      else {
        if (shown && shown.load === load) shown.coarse.levels[c] = r.peaks[c];
        await sendWave(c, r.max[c], r.peaks[c]);
      }
    }
  } catch (e) {
    silent.length = 0;
    console.error('silence check failed', e);
  }
  if (load === loads) await maxApi.outlet('wl_checked', ...silent);
}

async function doInspect(file) {
  if (busy) return; // an import is running: its recording stays on screen
  try {
    const info = inspect(toPosix(file));
    // Only now does the file take the place of the one before.
    const load = ++loads;
    if (check) check.cancelled = true;
    check = null;
    lastFile = file;
    stopReading();
    shown = null;
    const f = info.format;
    const payload = {
      path: info.path,
      playPath: info.path.startsWith('/Volumes/') ? toMaxPath(info.path) : info.path,
      fileName: info.fileName,
      channels: info.channels.map((c) => ({ index: c.index, name: c.name })),
      pairs: info.suggestedPairs,
      channelCount: f.channels,
      sampleRate: f.sampleRate,
      bits: f.bitsPerSample,
      isFloat: f.isFloat ? 1 : 0,
      duration: info.duration,
      recorder: info.recorder || '',
      scene: info.ixml ? info.ixml.scene : '',
      take: info.ixml ? info.ixml.take : '',
      outputDir: defaultOutputDir(info),
      warnings: info.warnings,
    };
    await maxApi.outlet('wl_info', encodeURIComponent(JSON.stringify(payload)));
    // Waveforms follow, one message per channel, then how many channels need a closer look.
    try {
      if (load !== loads) return;
      const o = overview(info, WAVE_BINS);
      shown = { load, info, coarse: { perSecond: o.bins / info.duration, levels: Object.fromEntries(o.peaks.map((p, i) => [i + 1, p])) }, fine: null };
      const quiet = [];
      for (let c = 1; c <= Math.min(f.channels, MAX_CHANNELS); c++) {
        if (load !== loads) return;
        if (o.approximate && o.max[c - 1] < SILENT) quiet.push(c);
        await sendWave(c, o.max[c - 1], o.peaks[c - 1]);
      }
      if (load !== loads) return;
      await maxApi.outlet('wl_waves_done', quiet.length);
      if (quiet.length && load === loads) checkQuiet(info, quiet, load); // carries on in the background
      if (windowOpen && load === loads) readFine();
    } catch (e) {
      console.error('overview failed', e);
      if (windowOpen) maxApi.outlet('wl_fine', 1); // there is nothing to wait for
    }
  } catch (e) {
    fail(e, toPosix(file));
  }
}
maxApi.addHandler('inspect', (...parts) => doInspect(parts.join(' ')));
// The interface has placed the last clip, or given up.
maxApi.addHandler('finished', () => {
  busy = false;
  restOrGoOn();
});

// ---------- levels for the window ----------

function stopReading() {
  if (reading) reading.cancelled = true;
  reading = null;
  if (wake) wake();
  wake = null;
}

// Listening and importing come first: a slow disk should not have to serve both.
function restOrGoOn() {
  const should = listening || busy;
  if (reading && should && !reading.resting) reading.resting = new Promise((resolve) => (wake = resolve));
  if (reading && !should && reading.resting) {
    reading.resting = null;
    wake();
    wake = null;
  }
}

// wl_fine 0: the levels are being read. wl_fine 1: the window can ask again.
async function readFine() {
  const mine = shown;
  if (!mine || reading) return;
  if (mine.fine) return maxApi.outlet('wl_fine', 1);
  const signal = (reading = { cancelled: false, resting: null });
  restOrGoOn();
  maxApi.outlet('wl_fine', 0);
  try {
    const fine = await readLevels(mine.info, { perSecond: FINE_PER_SECOND, signal });
    if (!fine) return;
    mine.fine = fine;
  } catch (e) {
    console.error('reading levels failed', e); // the coarse ones stay
  }
  if (reading !== signal) return;
  reading = null;
  maxApi.outlet('wl_fine', 1);
}

maxApi.addHandler('window', (open) => {
  windowOpen = !!open;
  listening = false;
  if (windowOpen) return void readFine();
  stopReading();
});
maxApi.addHandler('rest', (on) => {
  listening = !!on;
  restOrGoOn();
});
// `ask` comes back with the answer, so that the window can tell a late one.
maxApi.addHandler('lanes', async (ask, start, end, bars, ...channels) => {
  const from = shown && (shown.fine || shown.coarse);
  if (!from) return;
  for (const c of channels) if (from.levels[c]) await maxApi.outlet('wl_lane', ask, c, ...barsOf(from.levels[c], from.perSecond, start, end, bars));
});
maxApi.addHandler('strip', async (ask, bars) => {
  const from = shown && (shown.fine || shown.coarse);
  if (from) await maxApi.outlet('wl_strip', ask, ...meanBars(Object.values(from.levels).slice(0, MAX_CHANNELS), from.perSecond, shown.info.duration, bars));
});
// Listening normally plays the recording itself. If the player cannot, the interface asks
// for a short stereo file of one channel (or pair) instead. Times are seconds.
let previewFile = '';
let previewCount = 0;
maxApi.addHandler('preview', async (left, right, start, end) => {
  if (!lastFile) return;
  const source = toPosix(lastFile);
  try {
    const info = inspect(source);
    const rate = info.format.sampleRate;
    const startFrame = Math.round(start * rate);
    const out = path.join(os.tmpdir(), 'waveleaf-preview', process.pid + '-' + ++previewCount + '.wav');
    const r = preview(info, { left, right: right || undefined, startFrame, frames: Math.round(end * rate) - startFrame, outPath: out });
    const old = previewFile;
    previewFile = out;
    await maxApi.outlet('wl_preview', left, start, r.seconds, out);
    if (old) setTimeout(() => fs.unlink(old, () => {}), 3000);
  } catch (e) {
    fail(e, source);
  }
});
process.on('exit', () => {
  try {
    if (previewFile) fs.unlinkSync(previewFile);
  } catch (_) {}
});

maxApi.addHandler('resend', () => {
  busy = false; // the interface has restarted and knows of no import
  maxApi.outlet('wl_ready', lastFile ? 1 : 0);
  if (lastFile) return doInspect(lastFile);
});

maxApi.addHandler('extract', async (planText) => {
  if (job) return;
  const signal = { cancelled: false };
  job = signal;
  busy = true;
  restOrGoOn();
  let source = '';
  try {
    const plan = JSON.parse(decodeURIComponent(String(planText)));
    source = plan.path;
    let last = 0;
    let frames = {};
    if (plan.range) {
      const info = inspect(plan.path);
      const at = (seconds) => Math.min(info.frames, Math.round(seconds * info.format.sampleRate));
      frames = { startFrame: at(plan.range.start), endFrame: at(plan.range.end) };
    }
    const result = await extract(plan.path, {
      ...frames,
      channels: [].concat(plan.channels || []).filter(Number.isInteger),
      pairs: [].concat(plan.pairs || []).filter((p) => p && p.left).map((p) => [p.left, p.right]),
      names: plan.names || {},
      signal,
      onProgress: (p) => {
        const now = Date.now();
        if (now - last > 80 || p === 1) {
          last = now;
          maxApi.outlet('wl_progress', p);
        }
      },
    });
    for (const o of result.outputs) o.maxPath = toMaxPath(o.path);
    for (const o of result.outputs) await maxApi.outlet('wl_output', encodeURIComponent(JSON.stringify(o)));
    await maxApi.outlet('wl_done', encodeURIComponent(JSON.stringify({ duration: result.duration, outputDir: result.outputDir, count: result.outputs.length })));
  } catch (e) {
    busy = false;
    restOrGoOn();
    fail(e, source);
  } finally {
    job = null;
  }
});

maxApi.addHandler('cancel', () => {
  if (job) job.cancelled = true;
});

maxApi.outlet('wl_ready');

// DEV-AUTOTEST: if waveleaf.autotest.txt exists next to this script (line 1: a WAV path,
// line 2: optional mode 'manual' or 'stereo'), load it on start and run an import.
const autotest = require('path').join(__dirname, 'waveleaf.autotest.txt');
if (fs.existsSync(autotest)) {
  setTimeout(async () => {
    const lines = fs.readFileSync(autotest, 'utf8').split('\n');
    await doInspect(lines[0].trim());
    maxApi.outlet('wl_autotest', (lines[1] || 'auto').trim());
  }, 1500);
}
