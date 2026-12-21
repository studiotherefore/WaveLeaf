'use strict';
const test = require('node:test');
const assert = require('node:assert');
const {
  formatTime, parseTime, timeAt, makeRange, setEdge, edgeAt, playSpan,
  buildRows, canPair, toUntick, importPlan, clampScroll,
} = require('../WaveLeaf/waveleaf.logic');

const eq = assert.strictEqual;
const same = assert.deepStrictEqual;
const R = { start: 18, end: 47 };

// A channel list where the named channels are silent and unticked, as after loading.
function list(count, silentChannels, extra) {
  const silent = {};
  const sel = new Array(count).fill(true);
  for (const c of silentChannels || []) {
    silent[c] = true;
    sel[c - 1] = false;
  }
  return Object.assign({ count, pairs: {}, sel, silent, showSilent: false }, extra);
}
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

test('times are written with one to three decimals', () => {
  eq(formatTime(18, false), '0:18.0');
  eq(formatTime(18.25, false), '0:18.25');
  eq(formatTime(59.9996, false), '1:00.0');
  eq(formatTime(3738, true), '1:02:18.0');
  eq(formatTime(5, true), '0:00:05.0');
});

test('typed times are read', () => {
  eq(parseTime('47'), 47);
  eq(parseTime(' 0:05.5 '), 5.5);
  eq(parseTime('1:02:18'), 3738);
  eq(parseTime('90'), 90);
});

test('text that is not a time is refused', () => {
  for (const t of ['', 'abc', '-1', '0:75', '1:75:00', '1.2345', '1:2:3:4', '1:', undefined]) eq(parseTime(t), null);
});

test('a position on the waveform becomes a time in tenths, exact at both ends', () => {
  eq(timeAt(306 + 145, 306, 290, 75), 37.5);
  eq(timeAt(308, 306, 290, 75), 0);
  eq(timeAt(594, 306, 290, 75.33333), 75.33333);
  eq(timeAt(100, 306, 290, 75), 0);
  eq(timeAt(900, 306, 290, 75), 75);
  eq(timeAt(400, 306, 290, 75), 24.3);
});

test('a range works in either direction and is never empty', () => {
  same(makeRange(47, 18, 75), { start: 18, end: 47 });
  same(makeRange(10, 10.02, 75), { start: 10, end: 10.1 });
  same(makeRange(75, 75, 75), { start: 74.9, end: 75 });
});

test('a recording shorter than the shortest range is taken whole', () => {
  same(makeRange(0, 0.05, 0.05), { start: 0, end: 0.05 });
  same(makeRange(0.05, 0.05, 0.05), { start: 0, end: 0.05 });
});

test('a typed edge is taken only when it leaves a valid range', () => {
  same(setEdge(R, 'start', 5.5, 75), { start: 5.5, end: 47 });
  same(setEdge(R, 'end', 18.1, 75), { start: 18, end: 18.1 });
  eq(setEdge(R, 'start', 50, 75), null);
  eq(setEdge(R, 'end', 80, 75), null);
  eq(setEdge(R, 'end', 18.05, 75), null);
});

test('accepting the shown end of a recording unchanged keeps its exact end', () => {
  const whole = { start: 1, end: 75.3336 };
  same(setEdge(whole, 'end', parseTime(formatTime(75.3336, false)), 75.3336), whole);
});

test('edges can be grabbed from 4 pixels away', () => {
  eq(edgeAt(379, R, 306, 290, 75), 'start');
  eq(edgeAt(484, R, 306, 290, 75), 'end');
  eq(edgeAt(430, R, 306, 290, 75), '');
  eq(edgeAt(381, R, 306, 290, 75), '');
  eq(edgeAt(379, null, 306, 290, 75), '');
  eq(edgeAt(309, { start: 0, end: 1 }, 306, 290, 75), 'end'); // both within reach: the nearer one
});

test('playing from inside the range stops at its end, from outside at the end of the recording', () => {
  same(playSpan(R, 20, 75), { start: 20, end: 47 });
  same(playSpan(R, 18, 75), { start: 18, end: 47 });
  same(playSpan(R, 47, 75), { start: 47, end: 75 });
  same(playSpan(R, 5, 75), { start: 5, end: 75 });
  same(playSpan(null, 20, 75), { start: 20, end: 75 });
});

test('up to 8 channels nothing is hidden', () => {
  same(buildRows(list(8, [7, 8])), { rows: range(1, 8), hideable: 0 });
});

test('above 8 channels silent rows are hidden, and can be shown', () => {
  same(buildRows(list(9, [7, 8])), { rows: [1, 2, 3, 4, 5, 6, 9], hideable: 2 });
  same(buildRows(list(9, [7, 8], { showSilent: true })), { rows: range(1, 9), hideable: 2 });
  eq(buildRows(list(32, range(13, 32))).rows.length, 12);
});

test('only silent, unticked channels are hidden', () => {
  const l = list(9, [7, 8]);
  l.sel[6] = true; // silent, but ticked by the user
  l.sel[0] = false; // unticked, but it has sound
  same(buildRows(l), { rows: [1, 2, 3, 4, 5, 6, 7, 9], hideable: 1 });
});

test('a pair is hidden only when both sides are silent, and counts once', () => {
  const half = list(9, [1], { pairs: { 1: 2 } });
  same(buildRows(half), { rows: [1, 3, 4, 5, 6, 7, 8, 9], hideable: 0 });
  const both = list(9, [1, 2], { pairs: { 1: 2 } });
  same(buildRows(both), { rows: [3, 4, 5, 6, 7, 8, 9], hideable: 1 });
});

test('the ring works only with a free, visible next channel', () => {
  eq(canPair(1, list(9, [])), true);
  eq(canPair(3, list(9, [4])), false);
  eq(canPair(3, list(9, [4], { showSilent: true })), true);
  eq(canPair(9, list(9, [])), false);
  eq(canPair(1, list(9, [], { pairs: { 2: 3 } })), false);
  eq(canPair(2, list(9, [], { pairs: { 2: 3 } })), true);
});

test('a finished check unticks silent channels the user has not touched', () => {
  same(toUntick(list(4, [2, 4]), {}), [2, 4]);
  same(toUntick(list(4, [2, 4]), { 2: true }), [4]);
  same(toUntick(list(3, [1, 2, 3]), {}), []);
});

test('a finished check unticks a pair only when both sides are silent', () => {
  same(toUntick(list(4, [1], { pairs: { 1: 2 } }), {}), []);
  same(toUntick(list(4, [1, 2], { pairs: { 1: 2 } }), {}), [1, 2]);
  same(toUntick(list(4, [1, 2], { pairs: { 1: 2 } }), { 1: true }), []);
});

test('the import plan has ticked rows only, pairs together, and nothing beyond the list', () => {
  const l = list(6, [2], { pairs: { 3: 4 } });
  same(importPlan(l), { channels: [1, 3, 4, 5, 6], pairs: [{ left: 3, right: 4 }] });
  const long = list(40, []);
  long.count = 32;
  same(importPlan(long).channels, range(1, 32));
});

test('scrolling stops at the last full page', () => {
  eq(clampScroll(5, 12), 4);
  eq(clampScroll(3, 12), 3);
  eq(clampScroll(-1, 12), 0);
  eq(clampScroll(3, 6), 0);
});
