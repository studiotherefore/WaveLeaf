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
// the window's own patch
const sub = Object.values(boxes).find((b) => b.text === 'p window');
const subBoxes = sub ? Object.fromEntries(sub.patcher.boxes.map((b) => [b.box.id, b.box])) : {};
const inside = { boxes: subBoxes, cords: sub ? sub.patcher.lines.map(({ patchline: { source: [a, out], destination: [b, into] } }) => ({ from: subBoxes[a], out, to: subBoxes[b], into })) : [] };
const has = (from, out, to, into, all = cords) => all.some((c) => name(c.from).startsWith(from) && c.out === out && name(c.to).startsWith(to) && c.into === into);

test('every cord joins an outlet and an inlet that exist', () => {
  for (const c of [...cords, ...inside.cords]) assert.ok(c.from && c.to && c.out < c.from.numoutlets && c.into < c.to.numinlets);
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

test('the window is joined to the device and to Node', () => {
  for (const c of [
    ['waveleaf.ui.js', 4, 'route window', 0], ['route window', 0, 'pcontrol', 0], ['pcontrol', 0, 'p window', 0], ['route window', 1, 'p window', 0], ['p window', 0, 'waveleaf.ui.js', 0],
    ['node.script', 0, 'route wl_lane wl_strip wl_fine', 0], ['route wl_lane wl_strip wl_fine', 3, 'waveleaf.ui.js', 0],
    ['route wl_lane wl_strip wl_fine', 0, 'prepend wl_lane', 0], ['route wl_lane wl_strip wl_fine', 1, 'prepend wl_strip', 0], ['route wl_lane wl_strip wl_fine', 2, 'prepend wl_fine', 0],
    ['prepend wl_lane', 0, 'p window', 0], ['prepend wl_strip', 0, 'p window', 0], ['prepend wl_fine', 0, 'p window', 0],
  ]) assert.ok(has(...c), c.join(' '));
});

test('the window floats, can be resized and closed, and is typed in', () => {
  for (const c of [['inlet', 0, 'waveleaf.window.js', 0], ['waveleaf.window.js', 0, 'outlet', 0], ['waveleaf.window.js', 1, 'route where', 0], ['route where', 1, 'thispatcher', 0], ['route where', 0, 'trigger bang bang', 0], ['trigger bang bang', 1, 'mousestate', 0], ['trigger bang bang', 0, 'screensize', 0],
    ['mousestate', 1, 'pack 0 0', 0], ['mousestate', 2, 'pack 0 0', 1], ['pack 0 0', 0, 'prepend wl_pointer', 0], ['prepend wl_pointer', 0, 'waveleaf.window.js', 0], ['screensize', 1, 'prepend wl_screens', 0], ['prepend wl_screens', 0, 'waveleaf.window.js', 0], ['screensize', 0, 'prepend wl_screen', 0], ['prepend wl_screen', 0, 'waveleaf.window.js', 0], ['textedit', 0, 'waveleaf.window.js', 0]]) assert.ok(has(...c, inside.cords), c.join(' '));
  const shape = Object.values(inside.boxes).find((b) => b.maxclass === 'message').text;
  for (const flag of ['float', 'grow', 'close', 'nozoom', 'nominimize', 'nomenu', 'noscroll']) assert.ok(shape.includes('window flags ' + flag), flag);
  assert.match(shape, /title WaveLeaf, window exec$/);
  assert.deepStrictEqual(sub.patcher.rect.slice(2), [940, 522]);
  assert.strictEqual(sub.patcher.openinpresentation, 1);
  assert.strictEqual(sub.patcher.boxes[0].box.varname, 'wlwname', 'in front of the drawing');
});
