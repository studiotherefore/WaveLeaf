'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { save } = require('../tools/video-text');

const eq = assert.strictEqual;
const TEXT = `{
  "captions": {
    "drop":     "Drop in a \\"poly\\" file.",
    "range":    "Drag to choose."
  },

  "end card": {
    "range":    "Free"
  }
}
`;
const SCENE = `{
  "name": "Forest",
  "script": [
    { "file": "01 Mixer", "pause": 1.0, "text": "Rolling." },
    { "sound": "footsteps", "pause": 0.5 },
    { "file": "04 Ana",   "pause": 0.6, "text": "[warmly] This is the place.", "range": "start" }
  ]
}
`;
function project(text = TEXT, scene = SCENE) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'waveleaf-text-'));
  fs.mkdirSync(path.join(dir, 'sound'));
  fs.writeFileSync(path.join(dir, 'text.json'), text);
  fs.writeFileSync(path.join(dir, 'sound', 'scene.json'), scene);
  test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { dir, text: () => fs.readFileSync(path.join(dir, 'text.json'), 'utf8'), scene: () => fs.readFileSync(path.join(dir, 'sound', 'scene.json'), 'utf8') };
}

test('saving a text changes that text and nothing else in the file', () => {
  const p = project();
  save(p.dir, 'captions/drop', 'New words.');
  eq(p.text(), TEXT.replace('Drop in a \\"poly\\" file.', 'New words.'));
  eq(p.scene(), SCENE);
});

test('the same name in two groups changes only in the group meant', () => {
  const p = project();
  save(p.dir, 'end card/range', 'Paid');
  eq(p.text(), TEXT.replace('"Free"', '"Paid"'));
});

test('quotes, backslashes, dollar signs and line breaks are saved safely', () => {
  const p = project();
  save(p.dir, 'captions/range', 'A "b" \\ $& $1\nnext');
  eq(JSON.parse(p.text()).captions.range, 'A "b" \\ $& $1 next');
  eq(JSON.parse(p.text())['end card'].range, 'Free');
});

test('a spoken line keeps its direction for the voice, and its timing', () => {
  const p = project();
  save(p.dir, 'spoken/04 Ana', 'Here we are.');
  eq(p.scene(), SCENE.replace('This is the place.', 'Here we are.'));
  save(p.dir, 'spoken/01 Mixer', '');
  eq(JSON.parse(p.scene()).script[0].text, '');
});

test('an unusually laid out file is still saved correctly', () => {
  const p = project('{"captions":{"note":"\\"range\\": \\"x\\"","range":"a"}}');
  save(p.dir, 'captions/range', 'b');
  assert.deepStrictEqual(JSON.parse(p.text()), { captions: { note: '"range": "x"', range: 'b' } });
});

test('unknown names, anything but text, and a file with a mistake are refused and change nothing', () => {
  const p = project();
  for (const id of ['captions/nothing', 'nothing/drop', 'spoken/99 Ana', 'captions/toString', '__proto__/x', 'captions', '']) assert.throws(() => save(p.dir, id, 'x'), /no text/i, id);
  assert.throws(() => save(p.dir, 'captions/drop', 5), /text/);
  assert.throws(() => save(p.dir, 'captions/drop', 'x'.repeat(301)), /long/);
  eq(p.text(), TEXT); eq(p.scene(), SCENE);
  const broken = TEXT.replace('",', '"');
  const q = project(broken);
  assert.throws(() => save(q.dir, 'captions/drop', 'x'), /typing mistake/);
  eq(q.text(), broken);
});

test('delivery, pause, loudness and reading of a line are saved in place', () => {
  const p = project('{}', SCENE.replace(/"pause": 0.6/, '"pause": 0.6, "level": -18'));
  const start = p.scene();
  save(p.dir, 'pause/04 Ana', 1.25);
  save(p.dir, 'level/04 Ana', -20);
  save(p.dir, 'delivery/04 Ana', 'softly');
  save(p.dir, 'reading/04 Ana', 2);
  eq(p.scene(), start.replace('"pause": 0.6, "level": -18, "text": "[warmly] This is the place."', '"pause": 1.25, "level": -20, "text": "[softly] This is the place.", "reading": 2'));
  save(p.dir, 'reading/04 Ana', 1);
  eq(JSON.parse(p.scene()).script[2].reading, 1);
});

test('a delivery can be removed and added, and never breaks the brackets', () => {
  const p = project();
  save(p.dir, 'delivery/04 Ana', '');
  eq(JSON.parse(p.scene()).script[2].text, 'This is the place.');
  save(p.dir, 'delivery/01 Mixer', ' [calm], ]tired ');
  eq(JSON.parse(p.scene()).script[0].text, '[calm, tired] Rolling.');
});

test('a pause, loudness or reading that makes no sense is refused', () => {
  const p = project();
  for (const [id, v] of [['pause/04 Ana', -1], ['pause/04 Ana', 31], ['pause/04 Ana', '1'], ['pause/04 Ana', null], ['level/04 Ana', 3], ['level/04 Ana', -61], ['reading/04 Ana', 3], ['reading/04 Ana', 1.5], ['pause/99 Ana', 1], ['pause/footsteps', 1]]) assert.throws(() => save(p.dir, id, v), Error, id + ' ' + v);
  eq(p.scene(), SCENE);
});
