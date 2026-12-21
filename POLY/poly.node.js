'use strict';
// POLY: Node for Max bridge between the device UI and the extraction engine.
const fs = require('fs');
const maxApi = require('max-api');
const { inspect } = require('./engine/wav');
const { extract, defaultOutputDir } = require('./engine/extract');

let job = null;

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
  maxApi.outlet('poly_error', e && e.name === 'WavError' ? e.message : 'Unexpected error: ' + (e && e.stack ? e.stack.split('\n').slice(0, 2).join(' ') : e));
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
    await maxApi.outlet('poly_info', encodeURIComponent(JSON.stringify(payload)));
  } catch (e) {
    fail(e);
  }
}
maxApi.addHandler('inspect', (...parts) => doInspect(parts.join(' ')));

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
          maxApi.outlet('poly_progress', p);
        }
      },
    });
    for (const o of result.outputs) o.maxPath = toMaxPath(o.path);
    for (const o of result.outputs) await maxApi.outlet('poly_output', encodeURIComponent(JSON.stringify(o)));
    await maxApi.outlet('poly_done', encodeURIComponent(JSON.stringify({ duration: result.duration, outputDir: result.outputDir, count: result.outputs.length })));
  } catch (e) {
    fail(e);
  } finally {
    job = null;
  }
});

maxApi.addHandler('cancel', () => {
  if (job) job.cancelled = true;
});

maxApi.outlet('poly_ready');

// DEV-AUTOTEST: if poly.autotest.txt exists next to this script (line 1: a WAV path,
// line 2: optional mode 'manual' or 'stereo'), load it on start and run an import.
const autotest = require('path').join(__dirname, 'poly.autotest.txt');
if (fs.existsSync(autotest)) {
  setTimeout(async () => {
    const lines = fs.readFileSync(autotest, 'utf8').split('\n');
    await doInspect(lines[0].trim());
    maxApi.outlet('poly_autotest', (lines[1] || 'auto').trim());
  }, 1500);
}
