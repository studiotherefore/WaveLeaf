'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { state, accept } = require('../tools/video-script');
const { save } = require('../tools/video-text');

const eq = assert.strictEqual;
function project() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'waveleaf-script-'));
  test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const put = (f, s) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), s); };
  put('sound/scene.json', JSON.stringify({ name: 'Forest', scene: '4', take: '2', people: { Ana: { track: 'Lav Ana' }, Mixer: {} }, script: [
    { file: '01 Mixer', pause: 1, level: -18, text: 'Rolling.' },
    { sound: 'footsteps', pause: 0.5 },
    { file: '02 Ana', pause: 1, level: -18, text: '[warmly] This is the place.' }] }, null, 2));
  put('sound/voices/01 Mixer.mp3', 'm1'); put('sound/voices/02 Ana.mp3', 'a1'); put('sound/spare/02 Ana.wav', 'a2');
  // the sound as it is after building it
  const build = () => { put('forest.js', '// x\nvar FOREST = ' + JSON.stringify({ made: state(dir).made }) + ';\n'); put('out/soundtrack.wav', 'x'); };
  return { dir, put, build, ana: () => state(dir).lines['02 Ana'] };
}

test('every line lists its readings', () => {
  const p = project();
  const s = state(p.dir);
  assert.deepStrictEqual(Object.keys(s.lines), ['01 Mixer', '02 Ana']);
  eq(s.lines['01 Mixer'].length, 2); eq(s.lines['01 Mixer'][1], null);
  assert.match(s.lines['02 Ana'][1].url, /^sound\/spare\/02%20Ana\.wav\?/);
  eq(s.lines['02 Ana'][0].old, false);
});

test('changed words or delivery mark both readings, and changing them back clears it', () => {
  const p = project(); p.ana();
  save(p.dir, 'spoken/02 Ana', 'Here we are.');
  eq(p.ana()[0].old, true); eq(p.ana()[1].old, true);
  eq(p.ana()[0].says, '[warmly] This is the place.');
  save(p.dir, 'spoken/02 Ana', 'This is the place.');
  eq(p.ana()[0].old, false);
  save(p.dir, 'delivery/02 Ana', 'angrily');
  eq(p.ana()[0].old, true);
});

test('capitals, spaces and punctuation alone do not ask for a new voice', () => {
  const p = project(); p.ana();
  save(p.dir, 'spoken/02 Ana', 'This  is the Place...');
  eq(p.ana()[0].old, false);
  save(p.dir, 'spoken/02 Ana', '');
  eq(p.ana()[0].old, true);
});

test('a new sound file says the words the script has now; the other reading stays marked', () => {
  const p = project(); p.ana();
  save(p.dir, 'spoken/02 Ana', 'Here we are.'); p.ana();
  p.put('sound/voices/02 Ana.mp3', 'a3');
  eq(p.ana()[0].old, false); eq(p.ana()[1].old, true);
});

test('a marked line can be accepted as it is', () => {
  const p = project(); p.ana();
  save(p.dir, 'spoken/02 Ana', 'Here we are.');
  accept(p.dir, '02 Ana');
  eq(p.ana()[0].old, false); eq(p.ana()[1].old, true);
  assert.throws(() => accept(p.dir, '99 Ana'), /no line/i);
});

test('the sound needs making again after a pause, loudness, reading or voice changed, not after words', () => {
  const p = project();
  eq(state(p.dir).ready, false);
  p.build(); eq(state(p.dir).ready, true);
  save(p.dir, 'spoken/02 Ana', 'Other words.'); eq(state(p.dir).ready, true);
  save(p.dir, 'reading/02 Ana', 2); eq(state(p.dir).ready, false);
  save(p.dir, 'reading/02 Ana', 1); eq(state(p.dir).ready, true);
  save(p.dir, 'pause/02 Ana', 2); eq(state(p.dir).ready, false);
  save(p.dir, 'pause/02 Ana', 1); eq(state(p.dir).ready, true);
  p.put('sound/voices/02 Ana.mp3', 'a4'); eq(state(p.dir).ready, false);
  p.build(); fs.rmSync(path.join(p.dir, 'out/soundtrack.wav')); eq(state(p.dir).ready, false);
});

test('the real recording was made from the script as the preview understands it', () => {
  const video = path.join(__dirname, '..', 'video');
  const made = spawnSync('python3', ['-c', 'import json,sys;sys.path.insert(0,sys.argv[1]);from made import made;print(json.dumps(made(sys.argv[1],json.load(open(sys.argv[1]+"/scene.json",encoding="utf-8")))))', path.join(video, 'sound')], { encoding: 'utf8' });
  eq(made.status, 0, made.stderr);
  assert.deepStrictEqual(JSON.parse(made.stdout), state(video, true).made);
});
