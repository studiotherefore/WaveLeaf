'use strict';
// The window, first as the device sees it: what it is told, and what its gestures do.
const test = require('node:test');
const assert = require('node:assert');
const { createUi, createWindow } = require('./ui-harness');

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

// ---------- the window itself, joined to the device ----------

function both(options) {
  const ui = createUi();
  load(ui, options);
  ui.clickOn('window');
  return { ui, win: createWindow(ui) };
}
const viewOf = (win) => ({ start: win.ctx.st.view.start, end: win.ctx.st.view.end });
const length = (win) => win.ctx.st.view.end - win.ctx.st.view.start;
const tellsBoth = ({ ui, win }, text) => ok(win.texts().includes(text) && ui.texts().includes(text), text);

test('it shows the recording, its tracks and the buttons', () => {
  const { win } = both();
  const t = win.texts();
  for (const w of ['Market.wav', '10 ch   24-bit   48 kHz   1:40   Sc 12 Tk 5', '2 silent hidden', 'All', 'Fit', 'Room', '5\u00b76', '-6.0 dB', 'S', '0:00.0', 'All 7 tracks', 'Drag across the tracks to choose a range', 'Place at', 'Start', 'Playhead', 'Import 7 tracks', '0:15']) ok(t.includes(w), w);
});

test('a click on a waveform plays that track from there, and turns it white', () => {
  const { ui, win } = both();
  win.click(win.x(40), win.y(2));
  same([ui.ctx.st.play.ch, Math.round(ui.ctx.st.play.start)], [3, 40]);
  ui.reach(45);
  ok(win.texts().includes('Only Mic 3') && win.texts().includes('0:45.0'));
  const white = win.rects().filter((r) => r.color[0] > 0.95 && r.color[1] > 0.95 && r.w === 3);
  const g = win.ctx.layout();
  ok(white.length >= 7 && white.every((r) => r.y >= g.gy + 2 * g.rowH && r.y < g.gy + 3 * g.rowH), white.length + ' white bars, all in its row');
  ok(white.every((r) => r.x >= win.x(39) && r.x <= win.x(45.1)));
});

test('S and Cmd with S, ticks, rings and the silent ones', () => {
  const p = both(), { ui, win } = p;
  win.clickOn('solo3');
  win.clickOn('solo4', 1);
  same(Object.keys(ui.ctx.st.solo), ['3', '4']);
  ok(win.texts().includes('Solo: Mic 3, Mic 4'));
  win.clickOn('solo3');
  win.clickOn('solo3');
  win.clickOn('tick2');
  tellsBoth(p, 'Import 6 tracks');
  win.clickOn('ring3');
  tellsBoth(p, '3\u00b74');
  tellsBoth(p, 'Import 5 tracks');
  win.clickOn('silent');
  tellsBoth(p, 'Hide 2 silent');
  win.clickOn('all'); // some: all
  tellsBoth(p, 'Import 8 tracks');
  win.clickOn('all');
  tellsBoth(p, 'Import');
  win.clickOn('cursor');
  eq(ui.ctx.st.atCursor, true);
  win.clickOn('start');
  eq(ui.ctx.st.atCursor, false);
});

test('dragging chooses a range, its edges move it, and Clear ends it', () => {
  const p = both(), { ui, win } = p;
  const y = win.y(1);
  win.drag([[win.x(20), y], [win.x(30), y], [win.x(60), y + 40]]);
  same(ui.shown().range, { start: 20, end: 60 });
  tellsBoth(p, '0:20.0');
  win.drag([[win.x(60) + 3, y], [win.x(70), y], [win.x(75), y]]);
  same(ui.shown().range, { start: 20, end: 75 });
  win.drag([[win.x(20), y], [win.x(85), y]]);
  same(ui.shown().range, { start: 75, end: 85 }, 'one edge across the other');
  win.click(win.x(5), y);
  same(ui.shown().range, { start: 75, end: 85 }, 'a click outside keeps it');
  win.clickOn('clear');
  eq(ui.shown().range, null);
});

test('a hand that trembles is still a click', () => {
  const { ui, win } = both();
  const x = win.x(40), y = win.y(1);
  win.drag([[x, y], [x + 2, y + 1], [x + 1, y]]);
  eq(ui.shown().range, null);
  ok(ui.ctx.st.play);
});

test('zoom with the buttons, with Cmd and scrolling, and back', () => {
  const { ui, win } = both();
  win.clickOn('in');
  near(length(win), 62.5);
  win.clickOn('out');
  near(length(win), 100);
  const x = win.x(30);
  win.wheel(x, win.y(2), 0, 0.1, 1);
  near(length(win), 61.9, 0.1);
  near(win.x(30), x, 0.5);
  const was = viewOf(win);
  win.wheel(x, win.y(2), -0.1, 0);
  ok(viewOf(win).start > was.start && Math.abs(length(win) - (was.end - was.start)) < 1e-9, 'sideways moves later');
  for (let i = 0; i < 30; i++) win.wheel(x, win.y(2), 0, 0.2, 1);
  near(length(win), 6);
  win.clickOn('fit');
  same(viewOf(win), { start: 0, end: 100 });
  same(ui.shown().range, null);
});

test('close up, edges are taken to a hundredth of a second', () => {
  const { ui, win } = both();
  while (length(win) > 6) win.clickOn('in');
  const v = viewOf(win), y = win.y(1);
  win.drag([[win.x(v.start + 1.234), y], [win.x(v.start + 3.337), y]]);
  const r = ui.shown().range;
  near(r.start, v.start + 1.234, 0.011);
  near(r.end, v.start + 3.337, 0.011);
  ok(Math.abs(r.end * 10 - Math.round(r.end * 10)) > 0.01, 'not only tenths');
});

test('the strip moves the view by its frame, zooms by its sides, and jumps beside it', () => {
  const { win } = both();
  win.clickOn('in');
  win.clickOn('in');
  const g = win.ctx.layout(), at = (t) => g.lx + (t / 100) * g.lw, y = g.stripY + 15;
  let v = viewOf(win);
  win.drag([[at(50), y], [at(55), y], [at(60), y]]);
  near(viewOf(win).start, v.start + 10, 0.1);
  v = viewOf(win);
  win.drag([[at(v.end), y], [at(95), y]]);
  near(viewOf(win).end, 95, 0.1);
  near(viewOf(win).start, v.start);
  win.drag([[at(viewOf(win).start), y], [at(99), y]]);
  near(length(win), 6);
  win.click(at(10), y);
  near((viewOf(win).start + viewOf(win).end) / 2, 10, 0.1);
});

test('the time scale moves the playhead', () => {
  const { ui, win } = both();
  const g = win.ctx.layout();
  win.click(win.x(25), g.rulerY + 8);
  near(ui.ctx.st.head, 25, 0.2);
  win.clickOn('play');
  near(ui.ctx.st.play.start, 25, 0.2);
  win.click(win.x(70), g.rulerY + 8);
  near(ui.ctx.st.play.start, 70, 0.2);
  win.clickOn('play');
  eq(ui.ctx.st.play, null);
});

test('the view follows the sound, unless the user is elsewhere', () => {
  const { ui, win } = both();
  while (length(win) > 20) win.clickOn('in');
  const v = viewOf(win), len = length(win);
  win.click(win.x(v.end - 1), win.y(0));
  ui.reach(v.end - 0.2);
  same(viewOf(win), v);
  ui.reach(v.end + 0.05);
  near(viewOf(win).start, v.end);
  near(length(win), len);
  win.ctx.st.view = { start: 0, end: len };
  ui.reach(v.end + 5);
  same(viewOf(win), { start: 0, end: len });
});

test('only the levels in view are asked for, once, and late ones of another view are not drawn', () => {
  const { win } = both();
  const g = win.ctx.layout(), n = win.asked.length;
  same(win.asked[n - 1].slice(1), [0, 100, g.lw / 4, 1, 2, 3, 4, 5, 6, 7, 8]);
  win.settle();
  win.texts();
  win.settle();
  eq(win.asked.length, n, 'nothing new, nothing asked');
  win.answers = false;
  const ask = win.asked[n - 1][0];
  win.clickOn('in');
  eq(win.asked.length, n + 1);
  win.ctx.wl_lane(ask, 1, ...new Array(g.lw / 4).fill(7));
  ok(!win.ctx.st.lanes[1].levels.includes(7));
});

test('when the fine levels have been read, it says so and asks again', () => {
  const { win } = both();
  win.ctx.wl_fine(0);
  ok(win.texts().includes('Reading levels\u2026'));
  const n = win.asked.length;
  win.ctx.wl_fine(1);
  win.settle();
  eq(win.asked.length, n + 1);
  ok(!win.texts().includes('Reading levels\u2026'));
});

test('many tracks: they share the height, and scroll when there are too many', () => {
  const { win } = both({ count: 32, silent: [], pairs: [] });
  let g = win.ctx.layout();
  eq(g.rowH, 20);
  ok(g.shown < 32 && !win.texts().includes('Mic 32'));
  win.wheel(100, g.gy + 50, 0, -1);
  ok(win.texts().includes('Mic 32'));
  win.wheel(100, g.gy + 50, 0, 1);
  ok(win.texts().includes('Mic 1'));
  win.drag([[win.hit('scroll').x, win.hit('scroll').y], [win.hit('scroll').x, 2000]]);
  ok(win.texts().includes('Mic 32'));
  eq(both({ count: 4, silent: [], pairs: [] }).win.ctx.layout().rowH, 40);
});

test('it follows its size, but gets no smaller than its smallest', () => {
  const { win } = both();
  win.resize(1200, 700);
  same(win.size(), [1200, 700]);
  const n = win.toPatch.length;
  win.resize(500, 200);
  same(win.toPatch[n], ['window', 'size', 260, 140, 260 + 780, 140 + 274]);
  same(win.toPatch[n + 1], ['window', 'exec']);
  win.resize(780, 274);
  const g = win.ctx.layout(), t = win.drawnTexts();
  const end = (w) => { const e = t.find((q) => q.text === w); return e.x + w.length * 4.7; };
  ok(end('Drag across the tracks to choose a range') <= t.find((q) => q.text === 'Place at').x);
  ok(g.shown >= 3);
});

test('its red button closes it, and the device knows', () => {
  const { ui, win } = both();
  win.clickOn('solo3');
  win.wind.visible = 0;
  win.settle();
  same([ui.ctx.st.window, Object.keys(ui.ctx.st.solo).length], [false, 0]);
  ui.clickOn('window');
  win.wind.visible = 1;
  win.settle();
  eq(ui.ctx.st.window, true);
  ok(win.texts().includes('Market.wav'));
});

test('another recording is shown whole, from its top, without the levels of the last', () => {
  const { ui, win } = both({ count: 32, silent: [], pairs: [] });
  win.clickOn('in');
  win.wheel(100, 300, 0, -1);
  win.answers = false;
  load(ui, { count: 3, silent: [], pairs: [], duration: 4, name: 'Short.wav' });
  win.settle();
  same([viewOf(win), win.ctx.st.top, Object.keys(win.ctx.st.lanes).length], [{ start: 0, end: 4 }, 0, 0]);
  win.answers = true;
  win.clickOn('in');
  same(viewOf(win), { start: 0, end: 4 }, 'shorter than the closest view');
  ok(win.texts().includes('Short.wav'));
});

// ---------- typing, the import, and what can come in between ----------

const typed = (win, words) => { win.editor.value = words; win.ctx.text(...words.split(' ')); win.settle(); };

test('a name is typed in its place, and the device has it too', () => {
  const p = both(), { win } = p;
  win.clickOn('name3');
  same([win.editor.hidden, win.editor.value], [0, 'Mic 3']);
  const [x, y, w, h] = win.editor.rect, t = win.drawnTexts().find((q) => q.text === 'Mic 4');
  near(x, t.x - 1.3);
  near(y, t.y - win.ctx.layout().rowH - 8.75);
  ok(x + w <= win.ctx.layout().px + 170 && h === 11, 'it stays in its column');
  ok(!win.texts().includes('Mic 3'), 'not written twice');
  typed(win, 'Ana wireless');
  eq(win.editor.hidden, 1);
  tellsBoth(p, 'Ana wireless');
  win.clickOn('name3');
  typed(win, '');
  tellsBoth(p, 'Mic 3');
});

test('a click elsewhere, or scrolling on, ends typing and keeps the words', () => {
  const { ui, win } = both({ count: 32, silent: [], pairs: [] });
  win.clickOn('name2');
  win.editor.value = 'Boom';
  win.clickOn('fit');
  same([win.editor.hidden, ui.ctx.st.names[2]], [1, 'Boom']);
  win.clickOn('name3');
  win.editor.value = 'Lav';
  win.wheel(100, 300, 0, -1);
  same([win.editor.hidden, ui.ctx.st.names[3]], [1, 'Lav']);
});

test('the times of the range are typed, and nonsense is ignored', () => {
  const p = both(), { ui, win } = p;
  ui.act('range', 20, 60);
  ui.act('ranged');
  win.clickOn('time-end');
  eq(win.editor.value, '1:00.0');
  typed(win, '0:45.5');
  same(ui.shown().range, { start: 20, end: 45.5 });
  tellsBoth(p, '0:45.5');
  win.clickOn('time-start');
  typed(win, 'never');
  same(ui.shown().range, { start: 20, end: 45.5 });
});

test('the import: the button fills and cancels, then only says so, and the result stays until a click', () => {
  const { ui, win } = both();
  ui.act('range', 20, 60);
  ui.act('ranged');
  win.clickOn('import');
  eq(ui.toNode('extract').length, 1);
  ui.send('wl_progress', 0.5);
  ok(win.texts().includes('Cancel') && win.texts().includes('Splitting audio'));
  const bar = win.rects().filter((r) => r.h === 18 && r.w > 50 && r.w < 60);
  eq(bar.length, 1, 'half of the button');
  eq(win.hit('tick1'), null, 'nothing can be changed now');
  win.clickOn('import');
  eq(ui.toNode('cancel').length, 1);
  ui.ctx.st.phase = 'importing';
  ui.ctx.setStatus('Creating tracks', 'dim');
  ok(win.texts().includes('Importing') && win.texts().includes('Creating tracks'));
  eq(win.hit('import'), null);
  ui.ctx.st.phase = 'idle';
  ui.ctx.setStatus('Imported 7 tracks, aligned, Warp off.', 'ok');
  ok(win.texts().includes('Imported 7 tracks, aligned, Warp off.') && !win.texts().includes('Clear'));
  win.click(400, win.ctx.layout().fy + 40);
  ok(win.texts().includes('Clear') && !win.texts().includes('Imported 7 tracks, aligned, Warp off.'));
});

test('a recording that has gone is said in both', () => {
  const p = both();
  p.ui.send('wl_error', 'Cannot find Market.wav.');
  tellsBoth(p, 'Cannot find Market.wav.');
});

test('closing while a name is typed keeps it; closing during a drag keeps the range', () => {
  for (const close of [({ ui }) => ui.clickOn('window'), ({ win }) => { win.wind.visible = 0; win.settle(); }]) {
    const p = both(), { ui, win } = p;
    win.clickOn('name3');
    win.editor.value = 'Ana';
    close(p);
    same([ui.ctx.st.names[3], ui.ctx.st.window, win.editor.hidden], ['Ana', false, 1]);
    const q = both();
    q.win.ctx.onclick(q.win.x(20), q.win.y(1), 1, 0, 0, 0, 0, 0);
    q.win.ctx.ondrag(q.win.x(40), q.win.y(1), 1, 0, 0, 0, 0, 0);
    close(q);
    same([q.ui.ctx.st.far, q.ui.ctx.st.drag], [false, null]);
    same(q.ui.ctx.st.range && [q.ui.ctx.st.range.start, q.ui.ctx.st.range.end], [20, 40]);
    q.ui.runTasks();
    ok(q.ui.sent.some((m) => m[1] === 'keep'));
    q.win.ctx.ondrag(500, 100, 0, 0, 0, 0, 0, 0); // the button comes up after the window has gone
  }
});

test('Undo in Live is followed in the window', () => {
  const { ui, win } = both();
  const before = ui.kept();
  win.clickOn('tick2');
  ok(win.texts().includes('Import 6 tracks'));
  ui.kept();
  ui.send('wl_restore', before);
  ok(win.texts().includes('Import 7 tracks'));
});

test('two devices, two windows: nothing is shared', () => {
  const a = both(), b = both({ name: 'Other.wav' });
  a.win.clickOn('tick2');
  ok(b.win.texts().includes('Import 7 tracks') && b.win.texts().includes('Other.wav'));
});

test('an hour of one channel, and one that was shorter than a second', () => {
  const long = both({ count: 1, silent: [], pairs: [], duration: 3900 }).win;
  ok(long.texts().includes('0:10:00') || long.texts().includes('10:00'));
  ok(long.texts().includes('Import 1 track'));
  const { ui, win } = both({ count: 2, silent: [], pairs: [], duration: 0.5 });
  win.drag([[win.x(0.1), win.y(0)], [win.x(0.4), win.y(0)]]);
  near(ui.shown().range.end - ui.shown().range.start, 0.3, 0.02);
});

test('a solo is light blue on the display, and dark blue on a light surface', () => {
  const { ui, win } = both();
  win.clickOn('solo3');
  ui.theme.live_surface_bg = [0.65, 0.65, 0.65, 1];
  win.texts(); // the theme is read while drawing
  const t = win.drawnTexts().find((q) => q.text === 'Solo: Mic 3');
  ok(t.color[2] < 0.6 && t.color[0] < 0.1, 'dark on the surface');
  same(Array.from(win.ctx.SOLO), [0.5, 0.74, 0.94, 1]);
  win.click(win.x(40), win.y(1));
  ok(win.rects().some((r) => r.w === 262 && r.color[2] === 0.94), 'the row that plays, on the display');
});

test('it follows Live\'s theme', () => {
  const { ui, win } = both();
  win.texts();
  ui.theme.live_surface_bg = [0.65, 0.65, 0.65, 1];
  ui.theme.live_lcd_bg = [0.14, 0.14, 0.14, 1];
  win.ctx.stale = false;
  win.ctx.paint();
  same(Array.from(win.ctx.C.surface), [0.65, 0.65, 0.65, 1]);
  ok(win.rects().some((r) => r.w === 940 && r.color[0] === 0.65));
});

// ---------- found in review ----------

test('typing goes on while the sound turns the page', () => {
  const { ui, win } = both();
  while (length(win) > 20) win.clickOn('in');
  const v = viewOf(win);
  win.click(win.x(v.end - 1), win.y(0));
  win.clickOn('name3');
  win.editor.value = 'Lav B';
  ui.reach(v.end + 0.05);
  near(viewOf(win).start, v.end);
  same([win.editor.hidden, ui.ctx.st.names[3]], [0, undefined]);
});

test('closed by its red button during a solo, it is complete when opened again', () => {
  const { ui, win } = both();
  win.clickOn('solo3');
  win.clickOn('play');
  win.wind.visible = 0;
  win.settle();
  eq(win.ctx.now, null);
  eq(win.ctx.followTask, null, 'no timer runs for a closed window');
  const n = win.asked.length;
  ui.clickOn('window');
  win.settle();
  eq(win.asked.length, n + 1);
  ok(win.ctx.st.lanes[1] && win.ctx.st.strip.length);
});

test('a click in the device ends typing in the window, before anything else happens', () => {
  const { ui, win } = both();
  win.clickOn('name3');
  win.editor.value = 'Lav Ben';
  ui.clickOn('import');
  eq(JSON.parse(decodeURIComponent(ui.toNode('extract').pop()[0])).names['3'], 'Lav Ben');
  eq(win.editor.hidden, 1);
});

test('typing ends when what is typed is no longer there', () => {
  const { ui, win } = both();
  ui.act('range', 20, 60);
  ui.act('ranged');
  win.clickOn('time-start');
  ui.act('clear');
  eq(win.editor.hidden, 1);
  ui.act('silent');
  win.clickOn('name9');
  eq(win.editor.hidden, 0);
  ui.act('silent');
  eq(win.editor.hidden, 1);
});

test('too small is put right once the corner is let go, however long it was dragged', () => {
  const { win } = both();
  const before = win.toPatch.length;
  for (let w = 700; w > 500; w -= 10) {
    win.wind.location = [260, 140, 260 + w, 440];
    win.ctx.look();
  }
  eq(win.toPatch.length, before, 'not while it is moving');
  win.settle();
  same(win.toPatch[before], ['window', 'size', 260, 140, 1040, 440]);
  const after = win.toPatch.length;
  win.settle();
  ok(win.toPatch.length > after, 'again, if it was not heard');
});

test('joining a channel that has a solo keeps the solo', () => {
  const { ui, win } = both();
  win.clickOn('solo2');
  win.clickOn('play');
  win.clickOn('ring1');
  same([Object.keys(ui.ctx.st.solo), routed(ui)], [['1'], [1, 2]]);
});

test('pictures that are no longer shown are given back', () => {
  const { win } = both();
  let made = 0, freed = 0;
  win.ctx.Image = function () { made++; this.freepeer = () => { freed++; }; };
  for (let i = 0; i < 5; i++) win.texts();
  ok(made >= 5 && freed >= made - 2, `${made} made, ${freed} freed`);
});

test('a window script that has just been loaded asks for what it should show', () => {
  const p = both();
  p.ui.sent.length = 0;
  p.win.ctx.now = null;
  p.win.ctx.askTask = null;
  p.win.editor.hidden = 0; // it was reloaded while something was typed
  p.win.ctx.hello();
  eq(p.win.editor.hidden, 1);
  ok(p.win.ctx.now && p.win.texts().includes('Market.wav'));
});

test('a device script that has just been loaded closes a window left open', () => {
  const ui = createUi();
  ui.send('wl_ready', 0);
  same(ui.toWindow('window'), [['close']]);
  load(ui);
  ui.clickOn('window');
  ui.send('wl_ready', 0);
  eq(ui.toWindow('window').length, 2, 'but not one that it has opened');
});

test('the first time, it asks where to open; afterwards it stays where it was put', () => {
  const { ui, win } = both();
  same(win.toPatch.filter((m) => m[0] === 'where').length, 1);
  win.ctx.wl_pointer(2500, 900);
  win.ctx.wl_screens(0, -200, 4030, 1240);
  win.ctx.wl_screen(0, 0, 1470, 956);
  same(win.toPatch.slice(-2), [['window', 'size', 2030, 338, 2970, 860], ['window', 'exec']]);
  const n = win.toPatch.length;
  ui.clickOn('window');
  win.settle();
  ui.clickOn('window');
  win.settle();
  eq(win.toPatch.length, n);
});

// ---------- found by the owner ----------

test('a name that is cut shows whole while the pointer is on it, as in the device', () => {
  const { ui, win } = both();
  const long = 'Lavalier microphone of Ana in the kitchen';
  ui.act('name', 3, encodeURIComponent(long));
  ok(!win.texts().includes(long), 'its column is narrower');
  const p = win.hit('name3');
  win.ctx.onidle(p.x + 5, p.y + 5);
  ok(win.texts().includes(long));
  win.ctx.onidle(win.x(50), win.y(3));
  ok(!win.texts().includes(long));
  const q = win.hit('name4'); // one that fits is written once
  win.ctx.onidle(q.x + 5, q.y + 5);
  eq(win.texts().filter((t) => t === 'Mic 4').length, 1);
  win.ctx.onidle(p.x + 5, p.y + 5);
  win.clickOn('name3');
  ok(!win.texts().includes(long), 'not over the box while it is typed');
});

test('Live\'s expand arrow opens the window: before the file name, orange while it is open', () => {
  const ui = createUi();
  load(ui);
  const h = ui.ctx.hits.find((e) => e.id === 'window') || (ui.texts(), ui.ctx.hits.find((e) => e.id === 'window'));
  ok(h.w >= 18 && h.h >= 16, 'large enough to hit');
  ok(h.x >= 104 && h.x + h.w <= 128, 'at the left, under the switch in the title bar');
  const colours = () => { ui.ctx.told = ''; ui.texts(); return Array.from(ui.ctx.arrowInk, (c) => Array.from(c)); };
  same(colours(), [Array.from(ui.ctx.mix(ui.ctx.C.panel, ui.ctx.C.text, 0.29)), Array.from(ui.ctx.C.text)]);
  ui.clickOn('window');
  same(colours(), [Array.from(ui.ctx.C.ctlOn), Array.from(ui.ctx.C.ctlOnFg)]);
  ok(ui.texts().includes('Market.wav') && ui.texts().includes('10 ch   24-bit   48 kHz   1:40   Sc 12 Tk 5'));
});

test('it finds its place in whichever order Max answers, and only once', () => {
  for (const order of [['wl_screens', 'wl_screen', 'wl_pointer'], ['wl_pointer', 'wl_screens', 'wl_screen'], ['wl_screen', 'wl_pointer', 'wl_screens']]) {
    const { win } = both();
    const say = { wl_screens: [0, 0, 1470, 956], wl_screen: [0, 0, 1470, 956], wl_pointer: [425, 749] };
    order.forEach((name) => win.ctx[name](...say[name]));
    same(win.toPatch.filter((m) => m[1] === 'size'), [['window', 'size', 265, 217, 1205, 739]], order.join());
  }
});
