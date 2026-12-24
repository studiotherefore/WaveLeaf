'use strict';
// The generated patch: every cord fits, and the player is wired to the interface and the track.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const file = path.join(__dirname, '..', 'WaveLeaf', 'WaveLeaf.amxd');
const { patcher } = JSON.parse(fs.readFileSync(file).subarray(32));
const boxes = Object.fromEntries(patcher.boxes.map((b) => [b.box.id, b.box]));
const name = (b) => b.text || b.filename || b.maxclass;
const cords = patcher.lines.map(({ patchline: { source: [a, out], destination: [b, into] } }) => ({ from: boxes[a], out, to: boxes[b], into }));
const has = (from, out, to, into) => cords.some((c) => name(c.from).startsWith(from) && c.out === out && name(c.to).startsWith(to) && c.into === into);

test('every cord joins an outlet and an inlet that exist', () => {
  for (const c of cords) assert.ok(c.from && c.to && c.out < c.from.numoutlets && c.into < c.to.numinlets);
});

test('the player feeds the matrix, the track and the interface', () => {
  for (let i = 0; i < 32; i++) assert.ok(has('sfplay~ 32 0 1', i, 'matrix~ 32 2', i));
  for (const c of [
    ['matrix~', 0, 'plugout~', 0], ['matrix~', 1, 'plugout~', 1],
    ['sfplay~', 32, 'snapshot~', 0], ['snapshot~', 0, 'prepend wl_playpos', 0], ['prepend wl_playpos', 0, 'waveleaf.ui.js', 0],
    ['sfplay~', 33, 'prepend wl_playdone', 0], ['prepend wl_playdone', 0, 'waveleaf.ui.js', 0],
    ['waveleaf.ui.js', 2, 'sfplay~', 0], ['waveleaf.ui.js', 3, 'route matrix snap keep recall', 0],
    ['route matrix snap keep recall', 0, 'matrix~', 0], ['route matrix snap keep recall', 1, 'snapshot~', 0],
  ]) assert.ok(has(...c), c.join(' '));
});

test('the choices are stored in the Set', () => {
  for (const c of [
    // nothing in between: with any word before the text, that word is what comes back
    ['route matrix snap keep recall', 2, 'pattr wlstate', 0],
    ['route matrix snap keep recall', 3, 'pattr wlstate', 0],
    ['pattr wlstate', 0, 'prepend wl_restore', 0], ['prepend wl_restore', 0, 'waveleaf.ui.js', 0],
  ]) assert.ok(has(...c), c.join(' '));
  const store = Object.values(boxes).find((b) => name(b) === 'pattr wlstate');
  assert.strictEqual(store.saved_object_attributes.parameter_enable, 1);
  const v = store.saved_attribute_attributes.valueof;
  assert.strictEqual(v.parameter_type, 3, 'any kind of data');
  assert.strictEqual(v.parameter_invisible, 1, 'stored, and not shown as something to automate');
  assert.deepStrictEqual(patcher.parameters[store.id], [v.parameter_longname, v.parameter_shortname, 0]);
});
