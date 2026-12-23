'use strict';
// Builds the video's soundtrack from the demo recording, and video/forest.js, which holds what
// the scenes draw of it: waveforms, spoken lines, range and the loudness under the end card.
// Run: node tools/build-video-sound.js   (after python3 video/sound/make-scene.py; needs ffmpeg)
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');
const { inspect } = require('../WaveLeaf/engine/wav.js');
const { overview } = require('../WaveLeaf/engine/overview.js');

const VIDEO = path.join(__dirname, '..', 'video');
const OUT = path.join(VIDEO, 'out');
const SR = 48000;
const TARGET = -17; // loudness of the whole soundtrack, LUFS

function ffmpeg(args) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', ...args], { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 30 });
  if (r.error || r.status) throw new Error('ffmpeg: ' + (r.error ? r.error.message : r.stderr));
  return r;
}
function load(file, channels) {
  const b = ffmpeg(['-v', 'error', '-i', file, '-f', 'f32le', '-ar', String(SR), ...(channels ? ['-ac', String(channels)] : []), '-']).stdout;
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
}

// ---- the recording ----
const timesFile = path.join(OUT, 'scene-times.json');
if (!fs.existsSync(timesFile)) throw new Error('Run python3 video/sound/make-scene.py first.');
const times = JSON.parse(fs.readFileSync(timesFile, 'utf8'));
const wav = path.join(OUT, times.file);
const inf = inspect(wav), f = inf.format;
const round = (a) => Array.from(a, (v) => Number(v.toPrecision(3)));
const coarse = overview(inf, 96), fine = overview(inf, 480);
const FOREST = {
  info: {
    path: '/' + inf.fileName, fileName: inf.fileName, channelCount: f.channels, bits: f.bitsPerSample, isFloat: 0, sampleRate: f.sampleRate, duration: inf.duration,
    recorder: '', scene: inf.ixml.scene, take: inf.ixml.take, pairs: inf.suggestedPairs, warnings: [], channels: inf.channels.map((c) => ({ index: c.index, name: c.name }))
  },
  peaks: coarse.peaks.map(round), max: Array.from(coarse.max, (v) => Number(v.toPrecision(6))), fine: fine.peaks.map(round),
  lines: times.lines, range: times.range, made: times.made
};
const box = vm.createContext({ FOREST });
vm.runInContext(fs.readFileSync(path.join(VIDEO, 'timeline.js'), 'utf8') + ';this.CUT = CUT', box);
const CUT = box.CUT;

// ---- the soundtrack ----
const N = Math.round(CUT.length * SR);
const L = new Float32Array(N), R = new Float32Array(N);
const smooth = (v) => { v = Math.max(0, Math.min(1, v)); return v * v * (3 - 2 * v); };
// Adds a source: get(i) gives [left, right] of its sample i. a to b in the video, fades in seconds.
function add(get, a, b, from, gain, fadeIn, fadeOut) {
  const at = Math.round(a * SR), n = Math.round((b - a) * SR), start = Math.round(from * SR);
  for (let i = Math.max(0, -at); i < n && at + i < N; i++) {
    const s = get(start + i), e = gain * smooth(i / SR / fadeIn) * smooth((n - i) / SR / fadeOut);
    L[at + i] += s[0] * e; R[at + i] += s[1] * e;
  }
}
const db = (v) => Math.pow(10, v / 20);
const rec = load(wav), ch = f.channels, val = (i, c) => rec[i * ch + c] || 0;
const find = (name) => inf.channels.findIndex((c) => c.name === name);
const lav = find(FOREST.lines.find((l) => l.video === 'listen').track), room = [inf.suggestedPairs[0].left - 1, inf.suggestedPairs[0].right - 1];
const mix = load(path.join(OUT, 'forest-listening-mix.wav'), 2);
const birds = load(path.join(VIDEO, 'sound', 'sounds', 'birds.mp3'), 2);
const even = 1 / Math.sqrt(birds.reduce((e, v) => e + v * v, 0) / birds.length); // to an average level of 0 dB
const bird = (i) => { const k = (i % (birds.length / 2)) * 2; return [birds[k] * even, birds[k + 1] * even]; };

add(bird, 0, CUT.listen - 0.15, 1, db(-38), 2.0, 1.6);                                              // birds under the opening
add((i) => { const v = val(i, lav); return [v, v]; }, CUT.listen, CUT.compare, CUT.listenFrom, db(0), 0.02, 0.03);
add((i) => [val(i, room[0]), val(i, room[1])], CUT.compare, CUT.stop, CUT.compareFrom, db(9), 0.02, 0.05);
add(bird, CUT.stop + 0.5, CUT.play + 0.5, 12, db(-42), 1.6, 0.6);                                   // and, fainter, while the range is chosen
add((i) => [mix[i * 2] || 0, mix[i * 2 + 1] || 0], CUT.play, CUT.length, FOREST.range.start, 1, 0.05, 1.3); // everything together

// Small sounds for the clicks: a short, soft tap.
let seed = 5;
const noise = () => ((seed = seed * 16807 % 2147483647) / 2147483647) * 2 - 1;
function tap(at, hz, gain, len) {
  let low = 0;
  for (let i = 0; i < len * SR * 6; i++) {
    const k = Math.round(at * SR) + i, t = i / SR, e = Math.min(1, t / 0.0008) * Math.exp(-t / len);
    low += (noise() - low) * 0.25;
    const v = gain * e * (0.6 * Math.sin(2 * Math.PI * hz * t) + 0.5 * low);
    if (k < N) { L[k] += v; R[k] += v; }
  }
}
tap(CUT.drop, 170, db(-19), 0.05);
[CUT.listen, CUT.compare, CUT.stop, CUT.press, CUT.release, CUT.click, CUT.hide].forEach((t) => tap(t - 0.03, 1500, db(-27), 0.006));
for (let i = 0; i < 4; i++) tap(CUT.fly + i * CUT.flyEach + CUT.flyLen * 0.8, [196, 220, 262, 330][i], db(-21), 0.07);

const pcm = new Float32Array(N * 2);
for (let i = 0; i < N; i++) { pcm[i * 2] = L[i]; pcm[i * 2 + 1] = R[i]; }
// Through a file, not a pipe: on macOS, ffmpeg now and then never heard that a long pipe had ended, and waited forever.
const unmixed = path.join(OUT, 'soundtrack.raw'), raw = ['-f', 'f32le', '-ar', String(SR), '-ac', '2', '-i', unmixed];
fs.writeFileSync(unmixed, Buffer.from(pcm.buffer));
const heard = Number(ffmpeg([...raw, '-af', 'ebur128', '-f', 'null', '-']).stderr.toString().match(/I:\s+(-[\d.]+) LUFS\s+Threshold(?![\s\S]*I:\s)/)[1]);
const sound = path.join(OUT, 'soundtrack.wav');
ffmpeg(['-v', 'error', '-y', ...raw, '-af', `volume=${TARGET - heard}dB,alimiter=limit=0.84:level=0:attack=3:release=80`, '-ar', String(SR), '-c:a', 'pcm_s24le', sound]);
fs.unlinkSync(unmixed);

// ---- loudness under the end card, 20 values a second, 0 to 1 ----
const step = SR / 20, levels = [];
for (let k = 0; k < 20 * 6 + 10; k++) {
  const from = Math.round((FOREST.range.start + CUT.end - CUT.play - 0.25) * SR) + k * step;
  let e = 0;
  for (let i = 0; i < step; i++) e += (mix[(from + i) * 2] || 0) ** 2;
  levels.push(Math.sqrt(e / step));
}
const top = levels.slice().sort((a, b) => a - b)[Math.floor(levels.length * 0.95)];
FOREST.end = levels.map((v) => Number(Math.min(1, Math.pow(v / top, 0.6)).toFixed(2)));

fs.writeFileSync(path.join(VIDEO, 'forest.js'), '// Written by tools/build-video-sound.js from the demo recording. Do not edit.\nvar FOREST = ' + JSON.stringify(FOREST) + ';\n');
console.log(`Wrote video/forest.js and video/out/soundtrack.wav (${CUT.length.toFixed(1)} s, was ${heard} LUFS, now ${TARGET})`);
console.log(Object.keys(CUT).map((k) => k + ' ' + CUT[k].toFixed(2)).join(', '));
