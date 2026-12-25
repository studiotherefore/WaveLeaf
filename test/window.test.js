'use strict';
// The window, first as the device sees it: what it is told, and what its gestures do.
const test = require('node:test');
const assert = require('node:assert');
const { createUi } = require('./ui-harness');

const eq = assert.strictEqual;
const same = assert.deepStrictEqual;
const span = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const near = (a, b, by = 0.02) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);

function load(ui, { count = 10, silent = [9, 10], pairs = [{ left: 5, right: 6, name: 'Room' }], duration = 100, name = 'Market.wav' } = {}) {
  ui.send('wl_info', encodeURIComponent(JSON.stringify({
    path: '/rec/' + name, playPath: '/rec/' + name, fileName: name, channelCount: count, bits: 24, isFloat: 0, sampleRate: 48000,
    duration, pairs, warnings: [], scene: '12', take: '5', channels: span(1, count).map((i) => ({ index: i, name: 'Mic ' + i })),
  })));
  for (let c = 1; c <= count; c++) ui.send('wl_wave', c, silent.includes(c) ? 0 : 0.5, ...new Array(192).fill(silent.includes(c) ? 0 : 200));
  ui.send('wl_waves_done', 0);
}
// The device with a recording and its window open.
function opened(options) {
  const ui = createUi();
  load(ui, options);
  ui.clickOn('window');
  ui.act('ready');
  ui.player();
  return ui;
}
const row = (ui, ch) => ui.shown().rows.find((r) => r.ch === ch);
const heard = (ui) => ui.shown().rows.filter((r) => r.heard).map((r) => r.ch);
// the channels, from 1, that reach the outputs now
const routed = (ui) => [...new Set(Array.from(ui.ctx.st.routes, (r) => r[0] + 1))];

test('the icon is there with a recording, and opens and closes the window', () => {
  const ui = createUi();
  eq(ui.hit('window'), null);
  load(ui);
  eq(ui.toWindow('window').length, 0);
  eq(ui.toWindow('wl_state').length, 0, 'nothing is told to a closed window');
  ui.clickOn('window');
  same(ui.toWindow('window'), [['open']]);
  same(ui.toNode('window'), [[1]]);
  ui.clickOn('window');
  same(ui.toWindow('window'), [['open'], ['close']]);
  same(ui.toNode('window'), [[1], [0]]);
  ui.clickOn('window');
  ui.act('closed'); // its own red button
  eq(ui.ctx.st.window, false);
  eq(ui.toWindow('window').length, 3);
});

test('the window is told everything it shows', () => {
  const s = opened().shown();
  eq(s.file, 'Market.wav');
  eq(s.meta, '10 ch   24-bit   48 kHz   1:40   Sc 12 Tk 5');
  eq(s.duration, 100);
  same(s.rows.map((r) => r.ch), [1, 2, 3, 4, 5, 7, 8]);
  same(s.rows[4], { ch: 5, right: 6, name: 'Room', on: 1, ring: 1, peak: '-6.0 dB', solo: 0, heard: 1, quiet: 0 });
  same([s.all, s.silentNote, s.silentLink], [1, '2 silent hidden', 1]);
  same([s.range, s.times, s.head, s.play], [null, null, 0, null]);
  same([s.what, s.whatKind], ['All 7 tracks', '']);
  same([s.cursor, s.phase, s.importText, s.canImport, s.idle], [0, 'idle', 'Import 7 tracks', 1, 1]);
});

test('every choice made in the window is the device\'s, and is told back', () => {
  const ui = opened();
  ui.act('tick', 2);
  same([row(ui, 2).on, ui.shown().all, ui.shown().importText], [0, 2, 'Import 6 tracks']);
  ui.act('ring', 5);
  same(ui.shown().rows.map((r) => r.ch), [1, 2, 3, 4, 5, 6, 7, 8]);
  ui.act('ring', 1);
  same([row(ui, 1).right, row(ui, 1).name], [2, 'Mic 1']);
  ui.act('all', 0);
  same([ui.shown().all, ui.shown().canImport, ui.shown().what], [0, 0, 'Nothing ticked']);
  ui.act('all', 1);
  ui.act('silent');
  same([ui.shown().rows.length, ui.shown().silentNote], [9, 'Hide 2 silent']);
  ui.act('place', 1);
  eq(ui.shown().cursor, 1);
  ui.act('name', 3, encodeURIComponent('Ana / wireless'));
  eq(row(ui, 3).name, 'Ana / wireless');
  ui.act('name', 3, '');
  eq(row(ui, 3).name, 'Mic 3');
});

test('choices reach the Set although the device is not drawn', () => {
  const ui = opened();
  ui.runTasks();
  ui.sent.length = 0;
  ui.act('tick', 2);
  ui.runTasks();
  const kept = ui.sent.filter((m) => m[1] === 'keep').pop();
  eq(JSON.parse(decodeURIComponent(kept[2])).ticks['2'], 0);
});

test('a range from the window is stored when it is let go, and moves the playhead', () => {
  const ui = opened();
  ui.runTasks();
  ui.sent.length = 0;
  ui.act('range', 20, 30);
  ui.act('range', 20, 41.5);
  ui.runTasks();
  eq(ui.sent.filter((m) => m[1] === 'keep').length, 0, 'not while it is dragged');
  ui.act('ranged');
  ui.runTasks();
  eq(ui.sent.filter((m) => m[1] === 'keep').length, 1);
  const s = ui.shown();
  same(s.range, { start: 20, end: 41.5 });
  same(s.times, { start: '0:20.0', end: '0:41.5', length: '21.5 s' });
  eq(s.head, 20);
  ui.act('time', 'end', '0:50');
  same(ui.shown().range, { start: 20, end: 50 });
  ui.act('time', 'end', 'soon');
  same(ui.shown().range, { start: 20, end: 50 });
  ui.act('clear');
  same([ui.shown().range, ui.shown().head], [null, 20]);
});

test('Play starts at the playhead, or at the range if the playhead is outside it, and goes back', () => {
  const ui = opened();
  ui.act('head', 40);
  ui.act('play');
  near(ui.ctx.st.play.start, 40);
  eq(ui.ctx.st.play.end, 100);
  ui.reach(45);
  same(ui.toWindow('wl_at').pop(), [45]);
  ui.act('play');
  same([ui.shown().play, ui.shown().head], [null, 40]);
  ui.act('range', 20, 60);
  ui.act('ranged');
  ui.act('head', 30);
  ui.act('play');
  same([ui.ctx.st.play.start, ui.ctx.st.play.end], [30, 60]);
  ui.act('play');
  ui.act('head', 80);
  ui.act('play');
  same([ui.ctx.st.play.start, ui.ctx.st.play.end], [20, 60]);
  ui.act('play');
  ui.act('clear');
  ui.act('head', 100);
  ui.act('play');
  eq(ui.ctx.st.play.start, 0, 'from the very end it starts again');
});

test('a click on the time scale while something plays goes there and keeps what is heard', () => {
  const ui = opened();
  ui.act('from', 3, 10);
  ui.reach(12);
  ui.wait(200);
  ui.act('head', 70);
  same([ui.ctx.st.play.ch, ui.ctx.st.play.start], [3, 70]);
  same([ui.shown().what, ui.shown().whatKind, ui.shown().head], ['Only Mic 3', 'solo', 70]);
});

test('S keeps one track, another S switches, Cmd adds, and the last one ends it', () => {
  const ui = opened();
  ui.act('solo', 3, 0);
  same(heard(ui), [3]);
  eq(ui.shown().what, 'Solo: Mic 3');
  ui.act('solo', 4, 0);
  same(heard(ui), [4]);
  ui.act('solo', 5, 1);
  same(heard(ui), [4, 5]);
  eq(ui.shown().what, 'Solo: Mic 4, Room');
  ui.act('play');
  same(routed(ui), [4, 5, 6]);
  ui.act('solo', 5, 0);
  same([heard(ui), routed(ui)], [[5], [5, 6]]);
  eq(ui.shown().importText, 'Import 7 tracks', 'the import is not changed by it');
  ui.act('solo', 5, 0);
  same(heard(ui), [1, 2, 3, 4, 5, 7, 8]);
  same(routed(ui).length, 8);
});

test('a solo is heard without a new start, also from one track, and on an unticked one', () => {
  const ui = opened();
  ui.act('tick', 2);
  ui.act('from', 3, 10);
  ui.reach(11);
  ui.player();
  ui.act('solo', 2, 0);
  ok(!ui.player().some((m) => m[0] === 'seek'));
  same(routed(ui), [2]);
  eq(ui.ctx.st.play.at, 11);
  eq(ui.shown().status, 'Playing Mic 2');
});
const ok = assert.ok;

test('the device\'s own Play obeys the solo while the window is open', () => {
  const ui = opened();
  ui.act('solo', 4, 0);
  ui.act('head', 25);
  ui.clickOn('play');
  same([routed(ui), ui.ctx.st.play.start], [[4], 25]);
  ok(ui.texts().includes('Playing Mic 4'));
});

test('closing ends the solo and the playhead; a playing solo stops, other sound goes on', () => {
  const ui = opened();
  ui.act('solo', 4, 0);
  ui.act('head', 25);
  ui.act('play');
  ui.act('closed');
  same([ui.ctx.st.play, ui.ctx.st.head, Object.keys(ui.ctx.st.solo).length], [null, 0, 0]);
  for (const start of [(u) => u.act('from', 3, 10), (u) => u.act('play')]) {
    const u = opened();
    start(u);
    u.act('closed');
    ok(u.ctx.st.play);
  }
});

test('Node rests while something plays', () => {
  const ui = opened();
  ui.act('play');
  same(ui.toNode('rest'), [[1]]);
  ui.act('play');
  same(ui.toNode('rest'), [[1], [0]]);
  ui.act('closed');
  ui.clickOn('play');
  eq(ui.toNode('rest').length, 2, 'without the window there is nothing to rest');
});

test('a message is there until the next click in the window', () => {
  const ui = opened();
  ui.ctx.setStatus('Imported 7 tracks, aligned, Warp off.', 'ok');
  same([ui.shown().status, ui.shown().statusKind], ['Imported 7 tracks, aligned, Warp off.', 'ok']);
  ui.act('touch');
  eq(ui.shown().statusKind, 'dim');
});

test('another recording starts afresh, and is told once', () => {
  const ui = opened();
  ui.act('solo', 4, 0);
  ui.act('head', 25);
  const id = ui.shown().id, before = ui.toWindow('wl_state').length;
  load(ui, { count: 2, silent: [], pairs: [], duration: 5, name: 'Other.wav' });
  const s = ui.shown();
  same([s.file, s.id !== id, s.head, s.what], ['Other.wav', true, 0, 'All 2 tracks']);
  const states = ui.toWindow('wl_state').slice(before).map((m) => JSON.parse(decodeURIComponent(m[0])));
  ok(states.every((t) => t.id === id || (t.file === 'Other.wav' && t.rows.length === 2)), 'never half of each');
});

test('undone to before the recording, the window closes', () => {
  const ui = opened();
  ui.ctx.unload();
  same(ui.toWindow('window').pop(), ['close']);
  eq(ui.ctx.st.window, false);
});

test('questions about levels go on to Node', () => {
  const ui = opened();
  ui.act('lanes', 7, 10, 20, 160, 1, 3);
  ui.act('strip', 8, 200);
  same(ui.toNode('lanes'), [[7, 10, 20, 160, 1, 3]]);
  same(ui.toNode('strip'), [[8, 200]]);
});
