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
const waveX = (seconds, duration = 75) => 306 + (seconds / duration) * 290;
function press(ui, ch, seconds) {
  const { y } = ui.hit('row' + ch + ':wave');
  ui.click(waveX(seconds), y);
}
// A loaded file with the player's messages so far put aside.
function ready(count, silent, options) {
  const ui = loaded(count, silent, options);
  ui.player();
  return ui;
}
const seeks = (messages) => messages.filter((m) => m[0] === 'seek');

test('a file is opened in the player once, when it loads', () => {
  const ui = loaded(6, []);
  assert.deepStrictEqual(ui.player().filter((m) => m[0] === 'open'), [['open', '/rec/Take 7.wav']]);
  press(ui, 3, 37.5);
  press(ui, 4, 10);
  eq(ui.player().filter((m) => m[0] === 'open').length, 0);
});

test('a click plays that channel on both sides from that point to the end', () => {
  const ui = ready(6, []);
  press(ui, 3, 37.5);
  assert.deepStrictEqual(ui.player(), [['matrix', 2, 0, ON, 10], ['matrix', 2, 1, ON, 10], ['snap', 1], ['seek', 37500, 75000]]);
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
  ui.send('wl_playpos', 42000);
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
  ui.send('wl_playpos', 74500);
  ui.wait(1300);
  eq(ui.ctx.st.play, null);
});

test('the play button uses the first ticked channel, then the last one heard', () => {
  const ui = ready(6, [1]);
  ui.clickOn('play');
  let m = ui.player();
  assert.deepStrictEqual(seeks(m), [['seek', 0, 75000]]);
  assert.deepStrictEqual(m[0], ['matrix', 1, 0, ON, 10]);
  ui.clickOn('play');
  assert.deepStrictEqual(ui.player().filter((x) => x[0] === 0), [[0]]);
  eq(ui.ctx.st.play, null);
  press(ui, 5, 20);
  ui.clickOn('play');
  ui.player();
  ui.clickOn('play');
  m = ui.player();
  assert.ok(m.some((x) => x[0] === 'matrix' && x[1] === 4 && x[3] === ON));
});

test('the play button uses the first channel when none is ticked', () => {
  const ui = ready(6, []);
  ui.clickOn('none');
  ui.clickOn('play');
  assert.deepStrictEqual(ui.player()[0], ['matrix', 0, 0, ON, 10]);
});

test('listening stops on a second click, another file, an import, and re-pairing that channel', () => {
  const stopped = (act) => {
    const ui = ready(6, []);
    press(ui, 3, 30);
    ui.player();
    act(ui);
    eq(ui.ctx.st.play, null);
    assert.ok(ui.player().some((m) => m[0] === 0));
  };
  stopped((ui) => press(ui, 3, 50));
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
  assert.ok(shows(ui, 'Limited to 30 seconds for this file.'));
  ui.send('wl_playpos', 5000);
  eq(ui.ctx.st.play.at, 35);
  press(ui, 4, 70); // the file stays in this mode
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
