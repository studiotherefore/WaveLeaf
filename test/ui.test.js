'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { createUi } = require('./ui-harness');

const eq = assert.strictEqual;
const span = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

// The interface after the bridge has described a file and sent every channel's levels.
function loaded(count, silent, options) {
  const ui = createUi();
  load(ui, count, silent, options);
  return ui;
}
function load(ui, count, silent, { checking = 0, pairs = [], warnings = [], ...info } = {}) {
  ui.send('wl_info', encodeURIComponent(JSON.stringify({
    path: '/rec/Take 7.wav', playPath: '/rec/Take 7.wav', fileName: 'Take 7.wav', channelCount: count, bits: 24, isFloat: 0, sampleRate: 48000,
    duration: 75, pairs, warnings, channels: span(1, count).map((i) => ({ index: i, name: 'Mic ' + i })), ...info,
  })));
  for (let c = 1; c <= Math.min(32, count); c++) ui.send('wl_wave', c, silent.includes(c) ? 0 : 0.5, ...new Array(96).fill(silent.includes(c) ? 0 : 200));
  ui.send('wl_waves_done', checking);
}
const ticked = (ui) => Array.from(ui.ctx.st.sel, (on, i) => (on ? i + 1 : 0)).filter(Boolean);
const listed = (ui) => Array.from(ui.ctx.buildRows(ui.ctx.channelList()).rows);
const shows = (ui, text) => ui.texts().includes(text);
function plan(ui) {
  ui.clickOn('import');
  return JSON.parse(decodeURIComponent(ui.toNode('extract').pop()[0]));
}

test('32 channels, 20 silent: the silent ones are hidden and can be shown', () => {
  const ui = loaded(32, span(13, 32));
  assert.deepStrictEqual(listed(ui), span(1, 12));
  assert.deepStrictEqual(ui.visible(), span(1, 8));
  assert.ok(shows(ui, 'Import 12 tracks') && shows(ui, '20 silent hidden'));
  ui.clickOn('silent');
  eq(listed(ui).length, 32);
  assert.ok(shows(ui, 'Hide 20 silent') && shows(ui, 'Import 12 tracks'));
  ui.clickOn('silent');
  eq(listed(ui).length, 12);
});

test('up to 8 channels silent ones are unticked and stay', () => {
  const ui = loaded(6, [5, 6]);
  assert.deepStrictEqual(ui.visible(), span(1, 6));
  assert.deepStrictEqual(ticked(ui), span(1, 4));
  eq(ui.hit('silent'), null);
});

test('nothing is unticked or hidden until the check has finished', () => {
  const ui = loaded(32, span(13, 32), { checking: 20 });
  eq(ticked(ui).length, 32);
  eq(listed(ui).length, 32);
  assert.ok(shows(ui, 'Checking 20 quiet channels'));
  eq(ui.hit('silent'), null);
  ui.send('wl_wave', 13, 0.5, ...new Array(96).fill(200));
  ui.send('wl_checked', ...span(14, 32));
  assert.deepStrictEqual(ticked(ui), span(1, 13));
  assert.ok(shows(ui, '19 silent hidden'));
});

test('one quiet channel is written in the singular', () => {
  assert.ok(shows(loaded(9, [9], { checking: 1 }), 'Checking 1 quiet channel'));
});

test('a channel ticked by hand during the check stays ticked', () => {
  const ui = loaded(9, [3, 4], { checking: 2 });
  ui.clickOn('row3:box');
  ui.clickOn('row3:box');
  ui.send('wl_checked', 3, 4);
  assert.deepStrictEqual(ticked(ui), [1, 2, 3, 5, 6, 7, 8, 9]);
  assert.deepStrictEqual(listed(ui), [1, 2, 3, 5, 6, 7, 8, 9]);
});

test('importing during a check takes every ticked channel', () => {
  assert.deepStrictEqual(plan(loaded(9, [3, 4], { checking: 2 })).channels, span(1, 9));
});

test('another file during a check starts clean', () => {
  const ui = loaded(32, span(20, 32), { checking: 13 });
  ui.send('onwheel', 400, 80, 0, -1);
  assert.ok(ui.ctx.st.top > 0);
  load(ui, 12, []);
  eq(ui.ctx.st.checking, 0);
  eq(ui.ctx.st.top, 0);
  eq(ui.ctx.st.showSilent, false);
  eq(Object.keys(ui.ctx.st.silent).length, 0);
  assert.deepStrictEqual(ticked(ui), span(1, 12));
});

test('All and None change only the channels in the list', () => {
  const ui = loaded(32, span(13, 32));
  ui.clickOn('all');
  assert.deepStrictEqual(ticked(ui), span(1, 12));
  ui.clickOn('silent');
  ui.clickOn('all');
  eq(ticked(ui).length, 32);
  eq(plan(ui).channels.length, 32);
});

test('only the first 32 of 40 channels are listed and imported', () => {
  const ui = loaded(40, [], { pairs: [{ left: 32, right: 33, name: 'Edge' }] });
  eq(listed(ui).length, 32);
  assert.ok(shows(ui, 'Only the first 32 can be imported.'));
  ui.clickOn('none');
  ui.clickOn('row1:box');
  assert.deepStrictEqual(plan(ui).channels, [1]);
});

test('the stereo ring beside a hidden channel does nothing until it is shown', () => {
  const ui = loaded(12, [4]);
  eq(ui.hit('row3:mode'), null);
  ui.clickOn('silent');
  assert.ok(ui.hit('row3:mode'));
});

test('splitting a pair gives both sides the tick the pair had', () => {
  const ui = loaded(4, [], { pairs: [{ left: 1, right: 2, name: 'Mix' }] });
  ui.clickOn('row1:box');
  ui.clickOn('row1:mode');
  assert.deepStrictEqual(ticked(ui), [3, 4]);
});

test('the wheel scrolls by whole rows and stops at the last page', () => {
  const ui = loaded(12, []);
  const row = 13 / 512; // one row of wheel travel
  ui.send('onwheel', 400, 80, 0, -row * 0.6);
  eq(ui.ctx.st.top, 0);
  ui.send('onwheel', 400, 80, 0, -row * 0.6);
  eq(ui.ctx.st.top, 1);
  ui.send('onwheel', 400, 80, 0, -1);
  assert.deepStrictEqual(ui.visible(), span(5, 12));
  ui.send('onwheel', 400, 80, 0, row * 1.1); // no leftover travel to undo first
  assert.deepStrictEqual(ui.visible(), span(4, 11));
  ui.send('onwheel', 40, 80, 0, 1); // over the file column
  eq(ui.ctx.st.top, 3);
});

test('the scrollbar is there only when needed, and can be dragged', () => {
  eq(loaded(8, []).hit('scroll'), null);
  const ui = loaded(32, []);
  const { x } = ui.hit('scroll');
  ui.drag([[x, 33], [x, 60], [x, 300], [x, 300]]);
  assert.deepStrictEqual(ui.visible(), span(25, 32));
  ui.drag([[x, 133], [x, 0], [x, 0]]);
  eq(ui.ctx.st.top, 0);
});

test('scrolling keeps a name that is being typed', () => {
  const ui = loaded(12, []);
  ui.clickOn('row2:name');
  eq(ui.editor.hidden, 0);
  ui.editor.value = 'Boom Left';
  ui.send('onwheel', 400, 80, 0, -1);
  eq(ui.editor.hidden, 1);
  eq(ui.ctx.st.names[2], 'Boom Left');
});

test('the name editor follows its row when silent channels go', () => {
  const ui = loaded(12, [1, 2], { checking: 2 });
  ui.clickOn('row5:name');
  const before = ui.editor.rect[1];
  ui.editor.value = 'Boom';
  ui.send('wl_checked', 1, 2);
  eq(ui.editor.hidden, 0);
  eq(ui.editor.rect[1], before - 26);
});

test('a channel is called silent only once that is certain', () => {
  const ui = loaded(8, [2, 3, 4], { checking: 3, pairs: [{ left: 3, right: 4, name: 'Amb' }] });
  eq(ui.texts().filter((t) => t === 'silent').length, 0);
  eq(ui.texts().filter((t) => t === 'quiet').length, 2);
  ui.send('wl_checked', 2, 3);
  eq(ui.texts().filter((t) => t === 'silent').length, 1);
  eq(ui.texts().filter((t) => t === 'quiet').length, 1);
});

// ---------- listening ----------

const ON = 0.9999999; // full level, written so that Max receives a decimal number
function press(ui, ch, seconds) {
  const { y } = ui.hit('row' + ch + ':wave');
  ui.click(ui.waveX(seconds), y);
}
// A loaded file with the player's messages so far put aside.
function ready(count, silent, options) {
  const ui = loaded(count, silent, options);
  ui.player();
  return ui;
}
const seeks = (messages) => messages.filter((m) => m[0] === 'seek');

test('a click plays that channel on both sides from that point to the end', () => {
  const ui = ready(6, []);
  press(ui, 3, 37.5);
  assert.deepStrictEqual(ui.player(), [['matrix', 2, 0, ON, 10], ['matrix', 2, 1, ON, 10], ['snap', 1], ['open', '/rec/Take 7.wav'], ['seek', 37500, 75000]]);
  assert.ok(shows(ui, 'Playing Mic 3'));
});

test('a pair plays left and right, and the channel before it is switched off', () => {
  const ui = ready(6, [], { pairs: [{ left: 1, right: 2, name: 'Mix' }] });
  press(ui, 3, 15);
  ui.player();
  press(ui, 1, 30);
  const m = ui.player();
  assert.deepStrictEqual(m.filter((x) => x[0] === 'matrix'), [['matrix', 2, 0, 0, 10], ['matrix', 2, 1, 0, 10], ['matrix', 0, 0, ON, 10], ['matrix', 1, 1, ON, 10]]);
  assert.deepStrictEqual(seeks(m), [['seek', 30000, 75000]]);
});

test('the playhead follows the player, and only within what is playing', () => {
  const ui = ready(6, []);
  press(ui, 3, 30);
  ui.send('wl_playpos', 0);
  eq(ui.ctx.st.play.at, 30);
  ui.reach(42);
  eq(ui.ctx.st.play.at, 42);
  ui.send('wl_playpos', 12000);
  eq(ui.ctx.st.play.at, 42);
});

test('an end signal straight after a new play belongs to the one before', () => {
  const ui = ready(6, []);
  press(ui, 3, 30);
  ui.wait(100);
  ui.send('wl_playdone');
  assert.ok(ui.ctx.st.play);
  ui.send('wl_playpos', 30100);
  ui.wait(100);
  ui.send('wl_playdone');
  eq(ui.ctx.st.play, null);
});

test('a play whose end signal was missed still ends', () => {
  const ui = ready(6, []);
  press(ui, 3, 74);
  ui.reach(74.5);
  ui.wait(1300);
  eq(ui.ctx.st.play, null);
});

const routed = (messages) => messages.filter((m) => m[0] === 'matrix').map((m) => m.slice(1, 4));

test('the play button plays every ticked channel together', () => {
  const ui = ready(6, [1], { pairs: [{ left: 3, right: 4, name: 'Room' }] });
  for (const c of [2, 3, 4, 5, 6]) ui.send('wl_wave', c, 0.1, ...new Array(96).fill(100)); // quiet enough to add up
  ui.clickOn('row6:box');
  ui.clickOn('play');
  const m = ui.player();
  assert.deepStrictEqual(routed(m), [[1, 0, ON], [1, 1, ON], [2, 0, ON], [3, 1, ON], [4, 0, ON], [4, 1, ON]]);
  assert.deepStrictEqual(seeks(m), [['seek', 0, 75000]]);
  assert.ok(shows(ui, 'Playing all 3 tracks'));
  ui.clickOn('play');
  assert.deepStrictEqual(ui.player().filter((x) => x[0] === 0), [[0]]);
  eq(ui.ctx.st.play, null);
});

test('a channel that was clicked does not change what the play button plays', () => {
  const ui = ready(3, []);
  press(ui, 3, 20);
  assert.ok(shows(ui, 'Playing Mic 3'));
  ui.clickOn('play');
  ui.player();
  ui.clickOn('play');
  assert.ok(shows(ui, 'Playing all 3 tracks'));
  const on = routed(ui.player()).filter((r) => r[2] > 0).map((r) => r[0]);
  assert.deepStrictEqual([...new Set(on)], [0, 1, 2]);
});

test('with one channel ticked the play button names it', () => {
  const ui = ready(3, [1, 2]);
  ui.clickOn('play');
  assert.ok(shows(ui, 'Playing Mic 3'));
});

test('the play button does nothing when no channel is ticked', () => {
  const ui = ready(6, []);
  ui.clickOn('none');
  eq(ui.hit('play'), null);
});

test('many channels together are turned down so that they cannot go over', () => {
  const ui = ready(8, []);
  const loud = Math.round(((20 * Math.log10(0.5) + 48) / 48) * 255);
  for (let c = 1; c <= 8; c++) ui.send('wl_wave', c, 0.5, ...new Array(96).fill(loud));
  ui.clickOn('play');
  const gains = routed(ui.player()).map((r) => r[2]);
  eq(gains.length, 16);
  for (const g of gains) assert.ok(g * 8 * 0.5 <= 1 && g > 0.2, 'gain ' + g);
  ui.clickOn('play');
  ui.player();
  press(ui, 2, 10);
  assert.deepStrictEqual(routed(ui.player()).filter((r) => r[2] > 0).map((r) => r[2]), [ON, ON], 'one by itself is at full level');
});

test('only the stretch that plays decides how far the mix is turned down', () => {
  const ui = ready(4, []);
  for (let c = 1; c <= 4; c++) ui.send('wl_wave', c, 1, ...span(0, 95).map((b) => (b < 48 ? 100 : 255)));
  ui.ctx.st.range = { start: 0, end: 30 };
  ui.clickOn('play');
  assert.ok(routed(ui.player()).every((r) => r[2] === ON));
});

test('ticks, pairs and All are followed while everything plays', () => {
  const ui = ready(4, []);
  for (let c = 1; c <= 4; c++) ui.send('wl_wave', c, 0.1, ...new Array(96).fill(100));
  ui.clickOn('play');
  ui.player();
  ui.clickOn('row2:box');
  let m = ui.player();
  assert.deepStrictEqual(routed(m).filter((r) => !r[2]), [[1, 0, 0], [1, 1, 0]]);
  eq(seeks(m).length, 0, 'it goes on without starting again');
  assert.ok(shows(ui, 'Playing all 3 tracks'));
  ui.clickOn('row3:mode');
  m = ui.player();
  assert.deepStrictEqual(routed(m).filter((r) => !r[2]), [[2, 1, 0], [3, 0, 0]]);
  assert.ok(ui.ctx.st.play);
  ui.clickOn('none');
  eq(ui.ctx.st.play, null);
});

test('a click on the channel that plays goes there', () => {
  const ui = ready(6, []);
  press(ui, 3, 30);
  ui.player();
  press(ui, 3, 60);
  assert.deepStrictEqual(seeks(ui.player()), [['seek', 60000, 75000]]);
  assert.ok(ui.ctx.st.play);
  eq(ui.ctx.st.play.ch, 3);
});

test('a click while everything plays goes on with that channel alone', () => {
  const ui = ready(3, []);
  ui.clickOn('play');
  ui.player();
  press(ui, 2, 45);
  const m = ui.player();
  assert.deepStrictEqual(routed(m).filter((r) => r[2]), [[1, 0, ON], [1, 1, ON]]);
  assert.deepStrictEqual(routed(m).filter((r) => !r[2]).map((r) => r[0]), [0, 0, 2, 2]);
  assert.ok(shows(ui, 'Playing Mic 2'));
});

test('the playhead crosses every channel that is heard', () => {
  const ui = ready(4, [4]);
  ui.clickOn('play');
  ui.reach(30);
  ui.texts();
  eq(ui.ctx.heardRow(1) && ui.ctx.heardRow(3), true);
  eq(ui.ctx.heardRow(4), false);
  press(ui, 2, 10);
  eq(ui.ctx.heardRow(1), false);
  eq(ui.ctx.heardRow(2), true);
});

test('when Live cannot play the recording itself, one channel is played and named', () => {
  const ui = ready(3, []);
  ui.ctx.st.temp = true;
  press(ui, 2, 10);
  ui.clickOn('play');
  ui.clickOn('play');
  assert.deepStrictEqual(ui.toNode('preview').pop().slice(0, 2), [2, 0]);
  eq(ui.ctx.st.play.all, false);
  assert.ok(shows(ui, 'This file plays one at a time: Mic 2'));
});

test('listening stops on the play button, another file, an import, and re-pairing that channel', () => {
  const stopped = (act) => {
    const ui = ready(6, []);
    press(ui, 3, 30);
    ui.player();
    act(ui);
    eq(ui.ctx.st.play, null);
    assert.ok(ui.player().some((m) => m[0] === 0));
  };
  stopped((ui) => ui.clickOn('play'));
  stopped((ui) => load(ui, 4, []));
  stopped((ui) => ui.clickOn('import'));
  stopped((ui) => ui.clickOn('row3:mode'));
  stopped((ui) => ui.clickOn('row2:mode')); // takes channel 3 as its right side
  const ui = ready(6, []);
  press(ui, 3, 30);
  ui.clickOn('row5:mode');
  assert.ok(ui.ctx.st.play);
});

test('a file that does not move in the player is played from a temporary file instead', () => {
  const ui = ready(6, []);
  press(ui, 3, 30);
  ui.send('wl_playpos', 0);
  ui.wait(400);
  eq(ui.toNode('preview').length, 0);
  ui.wait(200);
  assert.deepStrictEqual(ui.toNode('preview'), [[3, 0, 30, 75]]);
  ui.send('wl_playdone'); // from stopping the attempt that did not move
  assert.ok(ui.ctx.st.play);
  ui.player();
  ui.send('wl_preview', 3, 30, 30, '/tmp/p', '1.wav');
  assert.deepStrictEqual(ui.player(), [['matrix', 2, 0, 0, 10], ['matrix', 2, 1, 0, 10], ['matrix', 0, 0, ON, 10], ['matrix', 1, 1, ON, 10], ['snap', 1], ['open', '/tmp/p 1.wav'], ['seek', 0, 30000]]);
  assert.ok(shows(ui, 'Limited to 30 seconds this time.'));
  ui.reach(35);
  eq(ui.ctx.st.play.at, 35);
  press(ui, 4, 70); // the recording itself is tried once more
  ui.wait(100);
  assert.deepStrictEqual(ui.player().filter((m) => m[0] === 0 || m[0] === 'open' || m[0] === 'seek'), [[0], ['open', '/rec/Take 7.wav'], ['seek', 70000, 75000]]);
  ui.wait(600);
  eq(ui.toNode('preview').length, 2);
  ui.send('wl_preview', 4, 70, 5, '/tmp/p2.wav');
  ui.reach(71);
  press(ui, 3, 10); // it failed twice in a row: the file stays with temporary files
  assert.deepStrictEqual(ui.toNode('preview').pop(), [3, 0, 10, 75]);
  ui.send('wl_preview', 3, 10, 30, '/tmp/p3.wav');
  assert.ok(shows(ui, 'Limited to 30 seconds for this file.'));
  press(ui, 4, 70);
  assert.deepStrictEqual(ui.toNode('preview').pop(), [4, 0, 70, 75]);
  ui.send('wl_preview', 4, 70, 5, '/tmp/p2.wav');
  assert.ok(shows(ui, 'Playing Mic 4'));
});

test('a temporary file that arrives too late is not played', () => {
  const ui = ready(6, []);
  press(ui, 3, 30);
  ui.wait(600);
  load(ui, 4, []);
  ui.player();
  ui.send('wl_preview', 3, 30, 30, '/tmp/p.wav');
  eq(ui.player().length, 0);
  eq(ui.ctx.st.play, null);
});

test('when the recording cannot be found the device stays usable and tries afresh next time', () => {
  const ui = ready(6, []);
  press(ui, 3, 30);
  ui.wait(600);
  ui.send('wl_error', 'Cannot find Take 7.wav.');
  eq(ui.ctx.st.play, null);
  eq(ui.ctx.st.phase, 'idle');
  assert.ok(shows(ui, 'Cannot find Take 7.wav.'));
  ui.player();
  press(ui, 3, 30);
  assert.deepStrictEqual(ui.player().filter((m) => m[0] === 'open' || m[0] === 'seek'), [['open', '/rec/Take 7.wav'], ['seek', 30000, 75000]]);
});

// ---------- ranges ----------

const RANGE = { start: 18, end: 47 };
const rangeOf = (ui) => (ui.ctx.st.range ? { start: ui.ctx.st.range.start, end: ui.ctx.st.range.end } : null);
// Presses at one time on a channel's waveform, moves in steps, and lets go at another.
function sweep(ui, from, to, ch = 3) {
  const { y } = ui.hit('row' + ch + ':wave');
  const a = ui.waveX(from);
  const b = ui.waveX(to);
  ui.drag([[a, y], [a + (b - a) / 2, y], [b, y], [b, y]]);
}
function ranged(count = 6, silent = [], options) {
  const ui = ready(count, silent, options);
  sweep(ui, 18, 47);
  ui.player();
  return ui;
}
function type(ui, id, value) {
  ui.clickOn(id);
  ui.editor.value = value;
  ui.send('text', ...value.split(' '));
}

test('dragging across a waveform chooses a range, in either direction, and plays nothing', () => {
  for (const [a, b] of [[18, 47], [47, 18]]) {
    const ui = ready(6, []);
    sweep(ui, a, b);
    assert.deepStrictEqual(rangeOf(ui), RANGE);
    eq(ui.ctx.st.play, null);
    eq(ui.player().length, 0);
  }
});

test('moving 3 pixels or less is a click', () => {
  const ui = ranged();
  const { y } = ui.hit('row3:wave');
  ui.drag([[450, y], [453, y], [453, y]]);
  assert.deepStrictEqual(rangeOf(ui), RANGE);
  eq(ui.ctx.st.play.ch, 3);
});

test('a drag that comes back to where it began is still a drag', () => {
  const ui = ready(6, []);
  const { y } = ui.hit('row3:wave');
  ui.drag([[450, y], [480, y], [451, y], [451, y]]);
  eq(ui.ctx.st.play, null);
  assert.ok(rangeOf(ui));
});

test('edges can be dragged, past each other too, and a drag elsewhere starts over', () => {
  const ui = ranged();
  sweep(ui, 47, 60);
  assert.deepStrictEqual(rangeOf(ui), { start: 18, end: 60 });
  sweep(ui, 18, 70);
  assert.deepStrictEqual(rangeOf(ui), { start: 60, end: 70 });
  sweep(ui, 10, 20);
  assert.deepStrictEqual(rangeOf(ui), { start: 10, end: 20 });
});

test('a range dragged to the very end has the exact length of the recording', () => {
  const ui = ready(6, [], { duration: 75.33333 });
  const { y } = ui.hit('row3:wave');
  ui.drag([[400, y], [700, y], [700, y]]);
  eq(rangeOf(ui).end, 75.33333);
});

test('playing keeps to the range from inside it, and to the recording from outside', () => {
  const ui = ranged();
  press(ui, 3, 20);
  assert.deepStrictEqual(seeks(ui.player()), [['seek', 20000, 47000]]);
  press(ui, 4, 60);
  assert.deepStrictEqual(seeks(ui.player()), [['seek', 60000, 75000]]);
  ui.clickOn('play');
  ui.player();
  ui.clickOn('play');
  assert.deepStrictEqual(seeks(ui.player()), [['seek', 18000, 47000]]);
});

test('moving the end while listening carries on to the new end, or stops', () => {
  const ui = ranged();
  press(ui, 3, 20);
  ui.reach(30);
  ui.player();
  sweep(ui, 47, 40);
  assert.deepStrictEqual(ui.player(), [['seek', 30000, 40000]]);
  sweep(ui, 40, 25);
  eq(ui.ctx.st.play, null);
  assert.deepStrictEqual(ui.player().filter((m) => m[0] === 0), [[0]]);
});

test('clearing the range while listening carries on to the end of the recording', () => {
  const ui = ranged();
  press(ui, 3, 20);
  ui.reach(30);
  ui.player();
  ui.clickOn('clear');
  assert.deepStrictEqual(ui.player(), [['seek', 30000, 75000]]);
});

test('a range that does not touch what is playing leaves it alone', () => {
  const ui = ready(6, []);
  press(ui, 3, 60);
  ui.reach(61);
  ui.player();
  sweep(ui, 10, 20);
  eq(ui.player().length, 0);
  assert.ok(ui.ctx.st.play);
});

test('times can be typed', () => {
  const ui = ranged();
  assert.ok(shows(ui, '0:18.0') && shows(ui, '0:47.0') && shows(ui, '29.0 s'));
  type(ui, 'timeStart', '0:05.5');
  assert.deepStrictEqual(rangeOf(ui), { start: 5.5, end: 47 });
  eq(ui.editor.hidden, 1);
  for (const wrong of ['abc', '50', '9:00', '']) {
    type(ui, 'timeStart', wrong);
    assert.deepStrictEqual(rangeOf(ui), { start: 5.5, end: 47 });
  }
  type(ui, 'timeEnd', '61.25');
  assert.deepStrictEqual(rangeOf(ui), { start: 5.5, end: 61.25 });
  assert.ok(shows(ui, '1:01.25'));
  type(ui, 'row2:name', 'Boom Left');
  eq(ui.ctx.st.names[2], 'Boom Left');
});

test('clicking elsewhere accepts a typed time', () => {
  const ui = ranged();
  ui.clickOn('timeEnd');
  ui.editor.value = '40';
  ui.clickOn('row1:box');
  assert.deepStrictEqual(rangeOf(ui), { start: 18, end: 40 });
});

test('long recordings show hours, and the length goes first when space is short', () => {
  const ui = ready(6, [], { duration: 7500 });
  ui.ctx.st.range = { start: 3738.125, end: 3767.25 };
  assert.ok(shows(ui, '1:02:18.125') && shows(ui, '1:02:47.25') && shows(ui, 'Clear'));
  ui.ctx.box.rect = [0, 0, 600, 169];
  assert.ok(!shows(ui, '29.1 s') && shows(ui, 'Clear'));
});

test('Clear and another file remove the range', () => {
  let ui = ranged();
  ui.clickOn('clear');
  eq(rangeOf(ui), null);
  assert.ok(shows(ui, 'Click to listen. Drag to choose a range.'));
  ui = ranged();
  load(ui, 6, []);
  eq(rangeOf(ui), null);
});

test('the import carries the range, or nothing when there is none', () => {
  assert.deepStrictEqual(plan(ranged()).range, RANGE);
  assert.ok(!('range' in plan(ready(6, []))));
});

test('a result takes the place of the times until the next click', () => {
  const ui = ranged();
  ui.send('wl_error', 'No space left.');
  assert.ok(shows(ui, 'No space left.') && !shows(ui, '0:18.0'));
  ui.click(620, 25);
  assert.ok(shows(ui, '0:18.0') && !shows(ui, 'No space left.'));
});

test('the 30 second note is seen with a range too', () => {
  const ui = ranged();
  ui.ctx.st.temp = true;
  type(ui, 'timeEnd', '1:10');
  ui.clickOn('play');
  ui.send('wl_preview', ui.ctx.st.play.ch, 18, 30, '/tmp/p.wav');
  assert.ok(shows(ui, 'Only Mic 1, 30 seconds at most.'));
  ui.clickOn('play');
  press(ui, 2, 20);
  ui.send('wl_preview', 2, 20, 30, '/tmp/p.wav');
  assert.ok(shows(ui, 'Limited to 30 seconds for this file.'));
});

test('while splitting, dragging and typing times do nothing', () => {
  const ui = ranged();
  const { y } = ui.hit('row3:wave');
  ui.clickOn('import');
  ui.drag([[320, y], [360, y], [360, y]]);
  assert.deepStrictEqual(rangeOf(ui), RANGE);
  eq(ui.hit('timeStart'), null);
  eq(ui.hit('clear'), null);
});

test('self-test modes choose a range, then import it or play it', () => {
  let ui = ready(6, []);
  ui.send('wl_autotest', 'range');
  assert.deepStrictEqual(JSON.parse(decodeURIComponent(ui.toNode('extract')[0][0])).range, RANGE);
  ui = ready(6, []);
  ui.send('wl_autotest', 'rangepreview');
  assert.deepStrictEqual(seeks(ui.player()), [['seek', 18000, 47000]]);
  eq(ui.toNode('extract').length, 0);
});

// ---------- found in review ----------

test('a new file starts with nothing left over from the last', () => {
  const ui = ranged();
  type(ui, 'row2:name', 'Boom Left');
  ui.clickOn('row1:box');
  press(ui, 3, 20);
  ui.ctx.st.temp = true;
  ui.clickOn('row4:name');
  ui.sent.length = 0;
  load(ui, 6, [1]);
  eq(ui.editor.hidden, 1);
  eq(ui.ctx.st.temp, false);
  eq(ui.ctx.st.last, 0);
  assert.ok(shows(ui, 'Mic 2') && !shows(ui, 'Boom Left'));
  assert.deepStrictEqual(ticked(ui), span(2, 6)); // channel 1 was touched in the last file, not in this one
  const m = ui.player();
  const order = [0, 'fclose'].map((name) => m.findIndex((x) => x[0] === name));
  assert.ok(order[0] >= 0 && order[0] < order[1]);
  assert.ok(m.some((x) => x[0] === 'matrix' && x[1] === 'clear'));
  assert.ok(m.some((x) => x[0] === 'snap' && x[1] === 0));
});

test('positions beyond the end, or sooner than playback could get there, are ignored', () => {
  const ui = ranged();
  press(ui, 3, 20);
  ui.send('wl_playpos', 40000); // left over from what was playing before
  eq(ui.ctx.st.play.at, 20);
  eq(ui.ctx.st.play.heard, false);
  ui.reach(46);
  ui.reach(47.5);
  eq(ui.ctx.st.play.at, 46);
});

test('when nothing moves, not even a temporary file, the next click tries the recording again', () => {
  const ui = ready(6, []);
  press(ui, 3, 30);
  ui.wait(600);
  ui.send('wl_preview', 3, 30, 30, '/tmp/p.wav');
  ui.wait(600);
  eq(ui.ctx.st.play, null);
  assert.ok(shows(ui, 'No sound from Live. Is audio on?'));
  ui.player();
  press(ui, 3, 30);
  assert.deepStrictEqual(seeks(ui.player()), [['seek', 30000, 75000]]);
});

test('with temporary files, the channel before stops at once', () => {
  const ui = ready(6, []);
  ui.ctx.st.temp = true;
  press(ui, 3, 30);
  ui.send('wl_preview', 3, 30, 30, '/tmp/p.wav');
  ui.reach(31);
  ui.player();
  press(ui, 4, 30);
  assert.deepStrictEqual(ui.player().filter((m) => m[0] === 0), [[0]]);
  ui.wait(200);
  ui.send('wl_playdone'); // from that stop
  ui.send('wl_playpos', 500);
  assert.ok(ui.ctx.st.play);
  eq(ui.ctx.st.play.heard, false);
  ui.send('wl_preview', 3, 30, 30, '/tmp/late.wav'); // asked for before the switch
  ui.send('wl_preview', 4, 50, 25, '/tmp/other.wav');
  eq(ui.player().filter((m) => m[0] === 'open').length, 0);
});

test('a very short play ends with its own end signal', () => {
  const ui = ready(6, []);
  ui.ctx.st.range = { start: 18, end: 18.1 };
  ui.clickOn('play');
  ui.reach(18.08);
  ui.wait(40);
  ui.send('wl_playdone');
  eq(ui.ctx.st.play, null);
});

test('a check that ends during an import leaves the import status alone', () => {
  const ui = loaded(6, [5, 6], { checking: 2 });
  ui.clickOn('import');
  ui.send('wl_checked', 5, 6);
  eq(ui.ctx.st.status, 'Splitting audio');
});

test('the bridge is told when an import is over', () => {
  const ui = ready(6, []);
  ui.clickOn('import');
  eq(ui.toNode('finished').length, 0);
  ui.send('importFailed', 'Live refused.');
  eq(ui.toNode('finished').length, 1);
});

// ---------- found in the final review ----------

test('one slow start does not limit the recording to 30 seconds from then on', () => {
  const ui = ready(6, []);
  for (let round = 0; round < 3; round++) {
    press(ui, 3, 30);
    ui.wait(600);
    ui.send('wl_preview', 3, 30, 30, '/tmp/p.wav');
    ui.reach(31);
    ui.player();
    press(ui, 4, 30);
    ui.wait(100);
    assert.deepStrictEqual(seeks(ui.player()), [['seek', 30000, 75000]]);
    ui.reach(31); // plays: the slow start is forgotten
    ui.clickOn('play');
    eq(ui.ctx.st.play, null);
  }
});

test('Live being held up for a while does not end playback or call for a temporary file', () => {
  const ui = ready(6, []);
  press(ui, 3, 30);
  ui.stall(2000);
  eq(ui.toNode('preview').length, 0);
  ui.reach(31);
  ui.stall(3000);
  assert.ok(ui.ctx.st.play);
  ui.reach(34);
  eq(ui.ctx.st.play.at, 34);
});

test('a click in a short recording plays from where it was made', () => {
  const ui = ready(2, [], { duration: 3 });
  ui.ctx.st.range = { start: 1, end: 2 };
  const { y } = ui.hit('row1:wave');
  ui.click(ui.waveX(1.96, 3), y);
  assert.deepStrictEqual(seeks(ui.player()), [['seek', 1960, 2000]]);
  ui.clickOn('play');
  ui.click(ui.waveX(0.97, 3), y); // on the edge line, which was rounded to 1.0 s
  assert.deepStrictEqual(seeks(ui.player()), [['seek', 1000, 2000]]);
});

test('a play too short to report a position ends without an error', () => {
  const ui = ready(1, [], { duration: 0.03 });
  ui.clickOn('play');
  ui.stall(6);
  ui.send('wl_playdone'); // from a stop just before
  assert.ok(ui.ctx.st.play);
  ui.stall(60);
  ui.send('wl_playdone');
  eq(ui.ctx.st.play, null);
  assert.ok(!shows(ui, 'No sound from Live. Is audio on?'));
});

test('an import that Live breaks off ends with a message, and the device stays usable', () => {
  for (const early of [true, false]) {
    const ui = ready(6, []);
    ui.clickOn('import');
    ui.liveFails = true;
    if (early) {
      ui.send('wl_done', encodeURIComponent(JSON.stringify({ duration: 75, dir: '/rec' })));
    } else { // at a later step
      ui.ctx.st.phase = 'importing';
      ui.ctx.later(() => { throw new Error('Live said no'); }, 10);
      ui.runTasks();
    }
    eq(ui.ctx.st.phase, 'idle');
    eq(ui.toNode('finished').length, 1);
    assert.ok(shows(ui, 'Import stopped: Live said no'));
  }
});

// ---------- letting go of the recording, so a card can be ejected ----------

// what the player was told about files and playing, since the last look
const orders = (ui) => ui.player().filter((m) => [0, 'open', 'seek', 'fclose'].includes(m[0]));

test('the recording is only open while it plays', () => {
  const ui = loaded(6, []);
  eq(orders(ui).length, 0);
  press(ui, 3, 30);
  assert.deepStrictEqual(orders(ui), [['open', '/rec/Take 7.wav'], ['seek', 30000, 75000]]);
  ui.reach(31);
  press(ui, 4, 40); // another channel of the same recording
  assert.deepStrictEqual(orders(ui), [['seek', 40000, 75000]]);
  ui.reach(41);
  ui.clickOn('play');
  assert.deepStrictEqual(orders(ui), [[0], ['fclose']]);
  press(ui, 3, 74);
  ui.reach(74.9);
  orders(ui);
  ui.wait(200);
  ui.send('wl_playdone'); // played to its end
  assert.deepStrictEqual(orders(ui), [['fclose']]);
});

test('a file that is dropped while another plays is not opened yet', () => {
  const ui = ready(6, []);
  press(ui, 3, 30);
  ui.reach(31);
  ui.player();
  load(ui, 4, []);
  assert.deepStrictEqual(orders(ui), [[0], ['fclose']]);
});

test('after a temporary file the recording starts once the player has let go of it', () => {
  const temporary = () => {
    const ui = ready(6, []);
    press(ui, 3, 30);
    ui.wait(600);
    assert.deepStrictEqual(orders(ui), [['open', '/rec/Take 7.wav'], ['seek', 30000, 75000], [0], ['fclose']]);
    ui.send('wl_preview', 3, 30, 30, '/tmp/p.wav');
    ui.runTasks();
    ui.reach(31);
    ui.player();
    press(ui, 4, 30);
    assert.deepStrictEqual(orders(ui), [[0], ['fclose']]);
    return ui;
  };
  let ui = temporary();
  ui.send('wl_preview', 4, 30, 30, '/tmp/late.wav'); // not asked for
  eq(orders(ui).length, 0);
  ui.wait(100);
  assert.deepStrictEqual(orders(ui), [['open', '/rec/Take 7.wav'], ['seek', 30000, 75000]]);
  ui.reach(31);
  eq(ui.ctx.st.play.at, 31);
  ui = temporary();
  ui.clickOn('play'); // stopped before it began
  ui.wait(200);
  eq(orders(ui).filter((m) => m[0] === 'open' || m[0] === 'seek').length, 0);
});

test('a range changed while the player lets go of a file counts for the start that follows', () => {
  const ui = ranged();
  ui.ctx.st.freeAt = 2e12; // the player is still busy
  press(ui, 3, 20);
  ui.ctx.st.range = { start: 18, end: 40 };
  ui.ctx.rangeChanged();
  eq(orders(ui).length, 0);
  ui.runTasks();
  assert.deepStrictEqual(orders(ui), [['open', '/rec/Take 7.wav'], ['seek', 20000, 40000]]);
});

test('the channel numbers of any pair fit between the checkbox and the name', () => {
  const c = createUi().ctx.cell(0);
  const widest = 25.3; // "13·14" or "31·32" in Ableton Sans Medium at 9.5, measured with the font itself
  const box = c.boxX + 9;
  assert.ok(c.numRight - widest >= box + 4, `the number starts ${(c.numRight - widest - box).toFixed(1)} px after the checkbox`);
  assert.ok(c.nameX - c.numRight >= 8, 'the name keeps its distance');
  assert.ok(c.nameX + c.nameW <= c.waveX - 8, 'the name ends before the waveform');
});

// ---------- the leaf in the file column ----------

const isGreen = (l) => l.color[1] > l.color[0] + 0.1 && l.color[1] > l.color[2] + 0.1;
const isGrey = (l) => Math.max(...l.color.slice(0, 3)) - Math.min(...l.color.slice(0, 3)) < 0.01;
const upright = (l) => Math.abs(l.from[0] - l.to[0]) < 0.01;
const tilted = (l) => Math.abs(Math.abs(l.from[0] - l.to[0]) - Math.abs(l.from[1] - l.to[1])) < 0.01;
const bars = (ui) => ui.leaf().slice(0, 7);

test('the leaf waits as a grey waveform until the engine is ready', () => {
  const ui = createUi();
  eq(ui.leaf().length, 7);
  assert.ok(bars(ui).every((l) => upright(l) && isGrey(l)));
  ui.wait(3000);
  assert.ok(bars(ui).every(isGrey));
});

test('then green runs through it from left to right, and it becomes the leaf', () => {
  const ui = createUi();
  ui.send('wl_ready');
  ui.wait(300);
  const half = bars(ui);
  assert.ok(isGreen(half[0]) && !isGreen(half[6]) && half.every(upright));
  ui.wait(1500);
  assert.ok(bars(ui).every((l) => isGreen(l) && tilted(l)));
  eq(ui.leaf().length, 9); // with the gap along the middle, and the stem
  eq(ui.ctx.leafTask, null);
});

test('the leaf stays green with and without a recording', () => {
  const ui = createUi();
  ui.send('wl_ready');
  ui.wait(2000);
  const empty = ui.leaf();
  load(ui, 4, []);
  ui.wait(3000);
  assert.deepStrictEqual(ui.leaf(), empty);
});

test('each new recording plays the leaf again, but does not restart one that is moving', () => {
  const ui = createUi();
  ui.send('wl_ready');
  ui.wait(300);
  const before = ui.ctx.st.leaf;
  load(ui, 4, []); // a saved Set brings its recording back at once
  assert.ok(ui.ctx.st.leaf >= before);
  ui.wait(2000);
  load(ui, 4, []);
  assert.ok(bars(ui).every(upright));
  ui.wait(2000);
  assert.ok(bars(ui).every(tilted));
  eq(ui.ctx.leafTask, null);
});

test('a leaf held up by Live goes straight to its end', () => {
  const ui = createUi();
  ui.send('wl_ready');
  ui.stall(9000);
  assert.ok(bars(ui).every((l) => isGreen(l) && tilted(l)));
  eq(ui.ctx.leafTask, null);
});

test('on a light theme the leaf is a darker green', () => {
  const ui = createUi();
  ui.send('wl_ready');
  ui.wait(2000);
  const dark = bars(ui);
  ui.theme.live_lcd_bg = [0.85, 0.85, 0.85, 1];
  bars(ui).forEach((l, i) => assert.ok(isGreen(l) && l.color[1] < dark[i].color[1] && l.color[1] < 0.7));
});

// ---------- names and the space they take ----------

const named = (names, options) => {
  const ui = loaded(names.length, [], options);
  names.forEach((n, i) => { ui.ctx.st.names[i + 1] = n; });
  ui.texts();
  return ui;
};
const widths = (ui) => [ui.ctx.WAVE_X, ui.ctx.WAVE_W];
const LONG = 'testing another title here long';

test('the columns stay where they are, whatever the names', () => {
  for (const names of [['Boom', 'Lav'], [LONG, 'Lav'], ['x'.repeat(200), '1']]) assert.deepStrictEqual(widths(named(names)), [263, 333]);
  const ui = named(['Boom', 'Lav 1', 'Lav 2']);
  ui.clickOn('row1:mode');
  ui.clickOn('row3:name');
  ui.editor.value = LONG;
  ui.send('commitEdit');
  ui.texts();
  assert.deepStrictEqual(widths(ui), [263, 333]);
  const c = ui.ctx.cell(0);
  assert.ok(c.nameX + c.nameW <= 263 - 8);
});

test('joining two channels keeps the name of the upper one', () => {
  const ui = named(['Guitar', 'Amp', 'Bass']);
  ui.clickOn('row1:mode');
  assert.ok(ui.texts().includes('Guitar'));
  eq(ui.ctx.st.names[1], 'Guitar');
  assert.deepStrictEqual(plan(ui).names, { 1: 'Guitar', 3: 'Bass' });
});

test('splitting them again gives both their own names back', () => {
  const ui = named(['Guitar', 'Amp']);
  ui.clickOn('row1:mode');
  ui.clickOn('row1:mode');
  assert.ok(ui.texts().includes('Guitar') && ui.texts().includes('Amp'));
});

test('channels without a typed name join under the name of the upper one', () => {
  const ui = loaded(3, []);
  ui.clickOn('row1:mode');
  assert.ok(ui.texts().includes('Mic 1'));
  assert.ok(!ui.texts().some((t) => t.includes('+')));
  assert.deepStrictEqual(plan(ui).names, { 1: 'Mic 1' });
});

test('a pair the recorder named keeps that name, also when joined again', () => {
  const ui = loaded(3, [], { pairs: [{ left: 1, right: 2, name: 'Room' }] });
  assert.ok(ui.texts().includes('Room'));
  ui.clickOn('row1:mode');
  assert.ok(ui.texts().includes('Mic 1'));
  ui.clickOn('row1:mode');
  assert.deepStrictEqual(plan(ui).names, { 1: 'Room' });
});

test('pointing at a name that is cut shows all of it', () => {
  const ui = named(['Boom', LONG]);
  assert.ok(!ui.texts().includes(LONG));
  let p = ui.hit('row2:name');
  ui.send('onidle', p.x, p.y);
  assert.ok(ui.texts().includes(LONG));
  p = ui.hit('row1:name');
  ui.send('onidle', p.x, p.y);
  assert.ok(!ui.texts().includes(LONG));
  p = ui.hit('row2:name');
  ui.send('onidle', p.x, p.y);
  ui.send('onidleout');
  assert.ok(!ui.texts().includes(LONG));
});

test('a name shown in full ends between two blocks of the waveform', () => {
  for (const name of [LONG, LONG + ' x', LONG + ' xyz']) {
    const ui = named(['Boom', name]);
    const p = ui.hit('row2:name');
    ui.send('onidle', p.x, p.y);
    const cover = ui.rects().filter((r) => r.x === 170 && r.h === 15).pop();
    const over = (cover.x + cover.w - 263) % 3;
    assert.ok(over < 0.01 || over > 2.99, name + ': ' + over);
    assert.ok(cover.x + cover.w >= 174 + name.length * 4.5 + 4);
  }
});

test('even the longest name shown in full stays within the panel', () => {
  const ui = named(['x'.repeat(200), 'Boom']);
  const p = ui.hit('row1:name');
  ui.send('onidle', p.x, p.y);
  const longest = ui.texts().filter((t) => /^x+/.test(t)).sort((a, b) => b.length - a.length)[0];
  assert.ok(174 + longest.length * 4.5 <= 650, longest.length + ' letters');
});

test('a name is typed in its column, exactly where it stands, and covers no waveform', () => {
  for (const names of [['Boom', 'Lav'], ['testing 123', 'tes'], [LONG, 'Lav']]) {
    const ui = named(names);
    const before = widths(ui);
    ui.clickOn('row2:name');
    ui.texts();
    const [x, y, w, h] = ui.editor.rect, row = ui.ctx.cell(1);
    assert.ok(x + w <= before[0] - 2, `the box ends at ${x + w}, the waveforms begin at ${before[0]}`);
    assert.ok(w >= 60, 'room for a short name: ' + w);
    assert.ok(y >= row.y && y + h <= row.y + 13.5, 'it keeps to its own row');
    // as measured in Live: the text stands 1.3 points into the box and 3.25 above a label's line
    assert.ok(Math.abs(x + 1.3 - row.nameX) < 0.1 && Math.abs(y - (row.y + 1.25)) < 0.1);
    assert.deepStrictEqual(widths(ui), before, 'nothing moves');
  }
});

test('the text box is one line that scrolls, in the colours of what it stands on', () => {
  const ui = named(['Boom', 'Lav']);
  ui.theme.live_lcd_bg = [0.9, 0.9, 0.9, 1];
  ui.texts();
  ui.clickOn('row1:name');
  const look = ui.editor.look;
  assert.deepStrictEqual([look.wordwrap, look.autoscroll], [[0], [1]]);
  assert.deepStrictEqual(look.bgcolor.flat(), [0.9, 0.9, 0.9, 1]);
  assert.deepStrictEqual(Array.from(look.textcolor.flat()), Array.from(ui.ctx.C.text));
});

test('a frame shows what is being typed in, and goes with it', () => {
  const ui = named(['Boom', 'Lav']);
  const frames = () => ui.rects().filter((r) => r.x === 170 && Math.abs(r.y - 30.5) < 0.01 && r.h === 14).length;
  eq(frames(), 0);
  ui.clickOn('row1:name');
  eq(frames(), 1);
  ui.editor.value = 'Boom';
  ui.send('commitEdit');
  eq(frames(), 0);
});

test('waveform blocks keep their width, whatever the room', () => {
  for (const names of [['Boom', 'Lav'], [LONG, 'Lav']]) {
    const ui = named(names);
    const [x, w] = widths(ui), y = ui.hit('row1:wave').y;
    const blocks = ui.rects().filter((r) => r.x >= x - 0.01 && r.x < x + w && r.y <= y && r.y + r.h >= y && r.h > 2 && r.h < 13 && r.w < 5 && r.w > 1.6);
    assert.ok(blocks.length > 80, blocks.length + ' blocks');
    const steps = blocks.slice(1).map((r, i) => r.x - blocks[i].x);
    assert.ok(Math.max(...steps) - Math.min(...steps) < 0.01);
    assert.ok(steps[0] > 2.9 && steps[0] < 3.2, 'one every ' + steps[0]);
    const last = blocks[blocks.length - 1];
    assert.ok(last.x + last.w <= x + w + 0.01 && last.x + last.w > x + w - 4, 'to the end');
  }
});

test('a short loud moment is seen, however many blocks there are', () => {
  const ui = named(['Boom', 'Lav']);
  const levels = new Array(192).fill(10);
  levels[101] = 255;
  ui.send('wl_wave', 1, 1, ...levels);
  const y = ui.hit('row1:wave').y;
  assert.ok(ui.rects().some((r) => r.h >= 9.9 && r.h <= 11 && r.w < 5 && r.y <= y && r.y + r.h >= y));
});

test('a time is typed exactly where it stands', () => {
  const ui = ranged();
  ui.clickOn('timeStart');
  ui.texts();
  const [x, y, w, h] = ui.editor.rect, t = ui.ctx.timeBoxes.start, end = ui.ctx.timeBoxes.end;
  assert.ok(Math.abs(x + 1.3 - t.x) < 0.1 && Math.abs(y - (t.y + 2.75)) < 0.1);
  assert.ok(x + w <= end.x, 'the end stays readable');
  assert.ok(h <= 12);
  assert.deepStrictEqual(Array.from(ui.editor.look.bgcolor.flat()), Array.from(ui.ctx.C.surface));
});

// ---------- what a Set remembers ----------

const TAKE = { path: '/rec/Take 7.wav', playPath: '/rec/Take 7.wav', fileName: 'Take 7.wav' };
// A device with a recording and every kind of choice made in it.
function chosen() {
  const ui = loaded(6, [6], { ...TAKE });
  ui.ctx.st.names[1] = 'Kick & "Co" é';
  ui.clickOn('row3:mode');
  ui.clickOn('row2:box');
  ui.clickOn('row6:box');
  ui.ctx.st.range = { start: 14, end: 55.8 };
  ui.clickOn('posCursor');
  return ui;
}
// The Set is opened again: the storage gives its text back, before or after the engine is ready.
function reopened(text, order = 'text first') {
  const ui = createUi();
  if (order === 'text first') ui.send('wl_restore', text);
  ui.send('wl_ready', 0);
  if (order !== 'text first') ui.send('wl_restore', text);
  return ui;
}
const choices = (ui) => ({ names: { ...ui.ctx.st.names }, pairs: { ...ui.ctx.st.pairs }, ticked: ticked(ui), range: ui.ctx.st.range && { ...ui.ctx.st.range }, cursor: ui.ctx.st.atCursor });

test('a Set brings back the recording and every choice', () => {
  const was = chosen(), text = was.kept();
  assert.ok(text && !/[\s,;$]/.test(text), 'one word, with nothing that Max reads as its own');
  for (const order of ['text first', 'engine first']) {
    const ui = reopened(text, order);
    assert.deepStrictEqual(ui.toNode('inspect'), [['/rec/Take 7.wav']], order);
    load(ui, 6, [6], { ...TAKE });
    assert.deepStrictEqual(choices(ui), choices(was));
    assert.ok(shows(ui, 'Kick & "Co" é'));
    assert.ok(shows(ui, '0:14.0') && shows(ui, '0:55.8'));
    eq(ui.kept() === null || ui.kept() === text, true, 'nothing new to remember');
  }
});

test('opening a Set plays and imports nothing', () => {
  const ui = reopened(chosen().kept());
  load(ui, 6, [6], { ...TAKE });
  ui.runTasks();
  assert.deepStrictEqual(ui.player().filter((m) => m[0] === 'open' || m[0] === 'seek'), []);
  eq(ui.toNode('extract').length, 0);
});

test('a new device remembers nothing, and asks for nothing', () => {
  for (const text of [0, '', 'nonsense', '%7B%22v%22%3A1', undefined]) {
    const ui = reopened(text);
    eq(ui.toNode('inspect').length, 0);
    eq(ui.kept(), null);
  }
});

test('every change is remembered, but not each step of a drag', () => {
  const ui = loaded(4, [], { ...TAKE });
  const first = ui.kept();
  ui.clickOn('row2:box');
  const second = ui.kept();
  assert.notStrictEqual(second, first);
  const y = ui.hit('row1:wave').y;
  ui.ctx.onclick(ui.waveX(10), y, 1);
  ui.ctx.ondrag(ui.waveX(20), y, 1);
  eq(ui.kept(), second);
  ui.ctx.ondrag(ui.waveX(30), y, 0);
  assert.notStrictEqual(ui.kept(), second);
});

test('a recording that has gone is named, and the choices wait for it', () => {
  const text = chosen().kept();
  const ui = reopened(text);
  ui.send('wl_error', 'Cannot find Take 7.wav.');
  assert.ok(shows(ui, 'Cannot find Take 7.wav.'));
  assert.ok(ui.texts().some((t) => /names and choices are kept/.test(t)));
  eq(ui.kept(), null, 'what the Set holds is left alone');
  load(ui, 6, [6], { ...TAKE, path: '/elsewhere/Take 7.wav', playPath: '/elsewhere/Take 7.wav' }); // found in another place and dropped
  assert.deepStrictEqual(choices(ui), choices(chosen()));
  assert.ok(decodeURIComponent(ui.kept()).includes('/elsewhere/Take 7.wav'));
});

test('another recording starts afresh', () => {
  const text = chosen().kept();
  for (const info of [
    { path: '/rec/Take 8.wav', playPath: '/rec/Take 8.wav', fileName: 'Take 8.wav' },
    { ...TAKE, duration: 80 }, // recorded over
  ]) {
    const ui = reopened(text);
    load(ui, 6, [], info);
    assert.deepStrictEqual(choices(ui), { names: {}, pairs: {}, ticked: [1, 2, 3, 4, 5, 6], range: null, cursor: false });
  }
  const fewer = reopened(text);
  load(fewer, 2, [], { ...TAKE });
  assert.deepStrictEqual(choices(fewer).names, {});
});

test('a file dropped later does not get the choices of the one before', () => {
  const ui = reopened(chosen().kept());
  load(ui, 6, [6], { ...TAKE });
  load(ui, 6, [6], { ...TAKE });
  assert.deepStrictEqual(choices(ui).names, {});
});

test('when the interface reloads, the engine sends the file and the choices come back', () => {
  const text = chosen().kept();
  const ui = createUi();
  ui.send('wl_ready', 1); // a file follows
  ui.send('wl_restore', text);
  eq(ui.toNode('inspect').length, 0, 'it need not be read twice');
  load(ui, 6, [6], { ...TAKE });
  assert.deepStrictEqual(choices(ui), choices(chosen()));
});

test('the engine being ready twice reads the recording once', () => {
  const ui = reopened(chosen().kept());
  ui.send('wl_ready', 0);
  ui.send('wl_restore', chosen().kept());
  eq(ui.toNode('inspect').length, 1);
});

test('a file that cannot be used is refused in the empty device too', () => {
  const ui = createUi();
  ui.send('wl_ready', 0);
  ui.send('wl_error', 'Not a WAV file (missing RIFF/WAVE header).');
  assert.ok(shows(ui, 'Not a WAV file (missing RIFF/WAVE header).'));
});

test('the engine sending the recording once more, just after a Set opens, changes nothing', () => {
  const text = chosen().kept();
  const ui = reopened(text);
  load(ui, 6, [6], { ...TAKE });
  const asked = ui.sent.filter((m) => m[1] === 'recall').length;
  ui.send('wl_ready', 1); // the answer to this script's own start, which came late
  eq(ui.sent.filter((m) => m[1] === 'recall').length, asked, 'what is on screen is newer than the storage');
  load(ui, 6, [6], { ...TAKE });
  assert.deepStrictEqual(choices(ui), choices(chosen()));
  eq(ui.kept(), null, 'nothing new to remember');
});

// ---------- Undo in Live: the storage gives back an earlier text ----------

test('Undo and Redo in Live go through the choices, and add no steps of their own', () => {
  const ui = loaded(6, [6], { ...TAKE });
  const steps = [ui.kept()], seen = [choices(ui)];
  const did = () => { steps.push(ui.kept()); seen.push(choices(ui)); };
  ui.ctx.st.names[1] = 'Kick'; did();
  ui.clickOn('row2:box'); did();
  ui.clickOn('row3:mode'); did();
  ui.ctx.st.range = { start: 14, end: 55.8 }; did();
  ui.clickOn('posCursor'); did();
  eq(new Set(steps).size, 6);
  for (const i of [4, 3, 2, 1, 0, 1, 2, 3, 4, 5]) {
    const count = ui.sent.filter((m) => m[1] === 'keep').length;
    ui.send('wl_restore', steps[i]);
    assert.deepStrictEqual(choices(ui), seen[i], 'step ' + i);
    ui.kept();
    eq(ui.sent.filter((m) => m[1] === 'keep').length, count, 'no new step');
  }
  eq(ui.toNode('inspect').length, 0, 'the same recording is not read again');
});

test('Undo back to before the recording empties the device, and Redo brings it back', () => {
  const ui = createUi();
  ui.send('wl_ready', 0);
  load(ui, 6, [6], { ...TAKE });
  ui.clickOn('row2:box');
  const text = ui.kept(), was = choices(ui);
  ui.clickOn('play');
  ui.send('wl_restore', 0);
  eq(ui.ctx.st.info, null);
  eq(ui.ctx.st.play, null, 'and is quiet');
  assert.ok(!shows(ui, 'Take 7.wav'));
  ui.runTasks();
  ui.send('wl_restore', text);
  assert.deepStrictEqual(ui.toNode('inspect'), [['/rec/Take 7.wav']]);
  load(ui, 6, [6], { ...TAKE });
  assert.deepStrictEqual(choices(ui), was);
});

test('Undo of loading another recording brings back the one before', () => {
  const ui = chosen(), text = ui.kept(), was = choices(ui);
  load(ui, 2, [], { path: '/rec/Take 8.wav', playPath: '/rec/Take 8.wav', fileName: 'Take 8.wav' });
  ui.kept();
  const count = ui.sent.filter((m) => m[1] === 'keep').length;
  ui.send('wl_restore', text);
  assert.deepStrictEqual(ui.toNode('inspect'), [['/rec/Take 7.wav']]);
  ui.kept(); // drawn while the file is being read
  load(ui, 6, [6], { ...TAKE });
  assert.deepStrictEqual(choices(ui), was);
  ui.kept();
  eq(ui.sent.filter((m) => m[1] === 'keep').length, count, 'no new step');
});

test('Undo tells apart two recordings with the same name', () => {
  const ui = chosen(), text = ui.kept();
  load(ui, 6, [6], { ...TAKE, path: '/day 2/Take 7.wav', playPath: '/day 2/Take 7.wav' });
  ui.kept();
  ui.send('wl_restore', text);
  assert.deepStrictEqual(ui.toNode('inspect'), [['/rec/Take 7.wav']]);
});

test('Undo during an import leaves the import alone', () => {
  const ui = loaded(4, [], { ...TAKE });
  const text = ui.kept();
  ui.clickOn('row2:box');
  ui.kept();
  ui.clickOn('import');
  eq(ui.ctx.st.phase, 'extracting');
  const count = ui.sent.filter((m) => m[1] === 'keep').length;
  ui.send('wl_restore', text);
  assert.deepStrictEqual(ticked(ui), [1, 3, 4]);
  ui.kept();
  eq(ui.sent.filter((m) => m[1] === 'keep').length, count + 1, 'the Set is given what is on screen');
});
