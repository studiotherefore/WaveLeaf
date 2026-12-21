'use strict';
// WaveLeaf: Node for Max bridge between the device UI and the extraction engine.
const fs = require('fs');
const maxApi = require('max-api');
const { inspect } = require('./engine/wav');
const { extract, defaultOutputDir } = require('./engine/extract');
const { overview } = require('./engine/overview');
const { preview } = require('./engine/preview');
const os = require('os');
const path = require('path');

let job = null;
const WAVE_BINS = 96;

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

function fail(e) {
  maxApi.outlet('wl_error', e && e.name === 'WavError' ? e.message : 'Unexpected error: ' + (e && e.stack ? e.stack.split('\n').slice(0, 2).join(' ') : e));
}

async function doInspect(file) {
  try {
    const info = inspect(toPosix(file));
    const f = info.format;
    const payload = {
      path: info.path,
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
    // Waveform previews follow, one message per channel: channel, peak (linear), then
    // WAVE_BINS levels from 0 to 255 on a 48 dB scale.
    try {
      const o = overview(info, WAVE_BINS);
      const count = Math.min(f.channels, 32);
      for (let c = 0; c < count; c++) {
        const levels = Array.from(o.peaks[c], (v) => (v > 0 ? Math.max(0, Math.min(255, Math.round(((20 * Math.log10(v) + 48) / 48) * 255))) : 0));
        await maxApi.outlet('wl_wave', c + 1, o.max[c], ...levels);
      }
      await maxApi.outlet('wl_waves_done');
    } catch (e) {
      console.error('overview failed', e);
    }
  } catch (e) {
    fail(e);
  }
}
let lastFile = '';
maxApi.addHandler('inspect', (...parts) => {
  lastFile = parts.join(' ');
  return doInspect(lastFile);
});
// Audition: write a short stereo file of one channel (or pair) starting at a point
// in the recording, and hand its path to the device's file player.
let previewFile = '';
let previewCount = 0;
maxApi.addHandler('preview', async (left, right, fraction, seconds) => {
  if (!lastFile) return;
  try {
    const out = path.join(os.tmpdir(), 'waveleaf-preview', process.pid + '-' + ++previewCount + '.wav');
    const r = preview(toPosix(lastFile), { left, right: right || undefined, startFraction: fraction, seconds: seconds || 30, outPath: out });
    const old = previewFile;
    previewFile = out;
    await maxApi.outlet('wl_preview', left, r.startFraction, r.seconds, r.sampleRate, out);
    if (old) setTimeout(() => fs.unlink(old, () => {}), 3000);
  } catch (e) {
    fail(e);
  }
});
process.on('exit', () => {
  try {
    if (previewFile) fs.unlinkSync(previewFile);
  } catch (_) {}
});

maxApi.addHandler('resend', () => {
  maxApi.outlet('wl_ready');
  if (lastFile) return doInspect(lastFile);
});

maxApi.addHandler('extract', async (planText) => {
  if (job) return;
  const signal = { cancelled: false };
  job = signal;
  try {
    const plan = JSON.parse(decodeURIComponent(String(planText)));
    let last = 0;
    const result = await extract(plan.path, {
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
    fail(e);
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
    lastFile = lines[0].trim();
    await doInspect(lastFile);
    maxApi.outlet('wl_autotest', (lines[1] || 'auto').trim());
  }, 1500);
}
