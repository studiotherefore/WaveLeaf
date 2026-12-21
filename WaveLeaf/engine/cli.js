#!/usr/bin/env node
'use strict';
// Usage:
//   node cli.js info  <file.wav>
//   node cli.js split <file.wav> [--out <dir>] [--channels 1,2,5] [--pairs auto|none|1-2,5-6]
//                                [--from <time>] [--to <time>]   times: 47, 1:02.5 or 1:02:18
const { inspect } = require('./wav');
const { extract } = require('./extract');

// Seconds from "47", "1:02.5" or "1:02:18", or null.
function parseTime(text) {
  if (!/^(\d+:){0,2}\d+(\.\d{1,3})?$/.test(String(text))) return null;
  return String(text).split(':').reduce((total, part) => total * 60 + Number(part), 0);
}

function describe(info) {
  const f = info.format;
  const lines = [];
  const mins = Math.floor(info.duration / 60);
  const secs = (info.duration - mins * 60).toFixed(2).padStart(5, '0');
  lines.push(info.fileName);
  lines.push('  ' + f.channels + ' channels, ' + f.bitsPerSample + '-bit ' + (f.isFloat ? 'float' : 'PCM') + ', ' + f.sampleRate + ' Hz, ' + mins + ':' + secs + ' (' + info.container + ')');
  if (info.recorder) lines.push('  Recorder: ' + info.recorder);
  if (info.ixml && (info.ixml.scene || info.ixml.take)) lines.push('  Scene ' + (info.ixml.scene || '-') + ', take ' + (info.ixml.take || '-'));
  if (info.bext && info.bext.originationDate) lines.push('  Recorded: ' + info.bext.originationDate + ' ' + info.bext.originationTime + ', time reference ' + info.bext.timeReference + ' samples');
  for (const c of info.channels) lines.push('  ' + String(c.index).padStart(2) + '  ' + c.name + (c.nameSource !== 'none' ? '  (' + c.nameSource + ')' : ''));
  for (const p of info.suggestedPairs) lines.push('  Suggested stereo pair: ' + p.left + '+' + p.right + ' "' + p.name + '"');
  for (const w of info.warnings) lines.push('  Warning: ' + w);
  return lines.join('\n');
}

async function main(argv) {
  const [cmd, file, ...rest] = argv;
  if (!cmd || !file || !['info', 'split'].includes(cmd)) {
    console.error('Usage: cli.js info <file.wav> [--json]\n       cli.js split <file.wav> [--out <dir>] [--channels 1,2] [--pairs auto|none|1-2,5-6] [--from 0:18] [--to 0:47]');
    return 2;
  }
  const opt = {};
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--json') opt.json = true;
    else if (rest[i] === '--out') opt.outputDir = rest[++i];
    else if (rest[i] === '--channels') opt.channels = rest[++i].split(',').map(Number);
    else if (rest[i] === '--pairs') {
      const v = rest[++i];
      opt.pairs = v === 'auto' || v === 'none' ? v : v.split(',').map((p) => p.split('-').map(Number));
    } else if (rest[i] === '--from' || rest[i] === '--to') {
      const key = rest[i] === '--from' ? 'from' : 'to';
      opt[key] = parseTime(rest[++i]);
      if (opt[key] === null) {
        console.error('Not a time: ' + rest[i] + '. Use 47, 1:02.5 or 1:02:18.');
        return 2;
      }
    } else {
      console.error('Unknown option: ' + rest[i]);
      return 2;
    }
  }
  try {
    if (cmd === 'info') {
      const info = inspect(file);
      if (opt.json) {
        delete info.bextRaw;
        console.log(JSON.stringify(info, null, 2));
      } else console.log(describe(info));
      return 0;
    }
    let last = -1;
    opt.onProgress = (p) => {
      const pct = Math.floor(p * 100);
      if (pct !== last && process.stderr.isTTY) process.stderr.write('\r' + pct + '%');
      last = pct;
    };
    if (opt.from !== undefined || opt.to !== undefined) {
      const rate = inspect(file).format.sampleRate;
      if (opt.from !== undefined) opt.startFrame = Math.round(opt.from * rate);
      if (opt.to !== undefined) opt.endFrame = Math.round(opt.to * rate);
    }
    const result = await extract(file, opt);
    if (process.stderr.isTTY) process.stderr.write('\r');
    for (const w of result.warnings) console.log('Warning: ' + w);
    for (const o of result.outputs) console.log(o.path);
    return 0;
  } catch (e) {
    console.error('Error: ' + e.message);
    return 1;
  }
}

main(process.argv.slice(2)).then((code) => process.exit(code));
