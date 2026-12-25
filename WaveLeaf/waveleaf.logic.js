// WaveLeaf: decisions that need no Max calls (ES5). The interface loads this with
// include(); the command line and the tests load it with require().
// Times are seconds. A range is { start, end } or null. Channels are numbered from 1.
// A list is { count, pairs, sel, silent, showSilent }: how many channels are listed,
// pairs[left] = right, sel[channel - 1] ticked, silent[channel] = true, silent rows shown.

var MIN_RANGE = 0.1;      // seconds
var EDGE_REACH = 4;       // pixels either side of a range edge that grab it
var END_SNAP = 3;         // pixels from either end of the waveform that mean the exact end
var VISIBLE_ROWS = 8;
var SAME_TIME = 0.001;    // times are shown to the millisecond

// ---------- times ----------

function pad2(n) {
  return (n < 10 ? '0' : '') + n;
}

// "0:18.0", or "1:02:18.0" when long. One to three decimals, as many as needed.
function formatTime(seconds, long) {
  var ms = Math.round(seconds * 1000);
  var s = ((ms % 60000) / 1000).toFixed(3).replace(/0{1,2}$/, '');
  if (ms % 60000 < 10000) s = '0' + s;
  var m = Math.floor(ms / 60000);
  return long ? Math.floor(m / 60) + ':' + pad2(m % 60) + ':' + s : m + ':' + s;
}

// Seconds from "47", "1:02.5" or "1:02:18", or null if the text is not a time.
function parseTime(text) {
  var t = String(text).replace(/^\s+|\s+$/g, '');
  if (!/^(\d+:){0,2}\d+(\.\d{1,3})?$/.test(t)) return null;
  var parts = t.split(':');
  var total = 0;
  for (var i = 0; i < parts.length; i++) {
    var v = Number(parts[i]);
    if (i > 0 && v >= 60) return null;
    total = total * 60 + v;
  }
  return total;
}

// ---------- ranges ----------

function timeAt(x, waveX, waveW, duration, steps) {
  if (x <= waveX + END_SNAP) return 0;
  if (x >= waveX + waveW - END_SNAP) return duration;
  steps = steps || 10; // per second
  return Math.min(duration, Math.round((x - waveX) / waveW * duration * steps) / steps);
}

function makeRange(a, b, duration) {
  if (duration <= MIN_RANGE) return { start: 0, end: duration };
  var start = Math.max(0, Math.min(a, b));
  var end = Math.min(duration, Math.max(a, b));
  if (end - start < MIN_RANGE) {
    end = Math.min(duration, start + MIN_RANGE);
    start = Math.min(start, end - MIN_RANGE);
  }
  return { start: start, end: end };
}

// The range with one edge moved to a typed time, or null if that is not a valid range.
function setEdge(range, which, seconds, duration) {
  if (Math.abs(seconds - duration) <= SAME_TIME) seconds = duration;
  var start = which === 'start' ? seconds : range.start;
  var end = which === 'end' ? seconds : range.end;
  if (start < 0 || end > duration || end - start < MIN_RANGE - 1e-9) return null;
  return { start: start, end: end };
}

function edgeAt(x, range, waveX, waveW, duration) {
  if (!range) return '';
  var a = Math.abs(x - (waveX + range.start / duration * waveW));
  var b = Math.abs(x - (waveX + range.end / duration * waveW));
  if (Math.min(a, b) > EDGE_REACH) return '';
  return a < b ? 'start' : 'end';
}

function playSpan(range, at, duration) {
  var inside = range && at >= range.start && at < range.end;
  return { start: at, end: inside ? range.end : duration };
}

// ---------- channels ----------

function leftOf(ch, pairs) {
  for (var k in pairs) if (pairs[k] === ch) return parseInt(k, 10);
  return 0;
}

function rowSilent(ch, list) {
  return !!list.silent[ch] && (!list.pairs[ch] || !!list.silent[list.pairs[ch]]);
}

// The channels that head a row, and how many rows are, or would be, hidden as silent.
function buildRows(list) {
  var rows = [];
  var hideable = 0;
  for (var ch = 1; ch <= list.count; ch++) {
    if (leftOf(ch, list.pairs)) continue;
    var quiet = list.count > VISIBLE_ROWS && !list.sel[ch - 1] && rowSilent(ch, list);
    if (quiet) hideable++;
    if (!quiet || list.showSilent) rows.push(ch);
  }
  return { rows: rows, hideable: hideable };
}

// Whether the stereo ring at a channel does anything: it splits an existing pair, or
// joins the channel with the next one if that is in the list and free.
function canPair(ch, list) {
  if (list.pairs[ch]) return true;
  var next = ch + 1;
  if (next > list.count || list.pairs[next]) return false;
  var rows = buildRows(list).rows;
  for (var i = 0; i < rows.length; i++) if (rows[i] === next) return true;
  return false;
}

// Channels to untick once the silent ones are known. Channels the user has ticked or
// unticked are left alone, and so is a recording that is silent throughout.
function toUntick(list, touched) {
  var out = [];
  var heard = false;
  for (var ch = 1; ch <= list.count; ch++) {
    if (!list.silent[ch]) heard = true;
    if (leftOf(ch, list.pairs) || touched[ch] || !rowSilent(ch, list)) continue;
    out.push(ch);
    if (list.pairs[ch]) out.push(list.pairs[ch]);
  }
  return heard ? out : [];
}

function importPlan(list) {
  var plan = { channels: [], pairs: [] };
  for (var ch = 1; ch <= list.count; ch++) {
    if (leftOf(ch, list.pairs) || !list.sel[ch - 1]) continue;
    plan.channels.push(ch);
    if (list.pairs[ch]) {
      plan.channels.push(list.pairs[ch]);
      plan.pairs.push({ left: ch, right: list.pairs[ch] });
    }
  }
  return plan;
}

// The first visible row, kept within a list of rowCount rows.
function clampScroll(top, rowCount) {
  return Math.max(0, Math.min(top, rowCount - VISIBLE_ROWS));
}

// ---------- the window's view ----------
// Which part of the recording the window shows: { start, end } in seconds.

var CLOSEST = 6;          // seconds in view at the closest zoom
var FINE_BELOW = 60;      // with less than this in view, times are taken to 0.01 s instead of 0.1 s
var TICK_ROOM = 74;       // pixels from one number on the time scale to the next, at least
var TICK_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600, 7200, 18000];
var FRAME_LEAST = 6;      // the strip's frame is never drawn narrower
var SIDE_REACH = 8;       // pixels outside the frame that still take its side

function keep(v, a, b) {
  return Math.max(a, Math.min(b, v));
}

function wholeView(duration) {
  return { start: 0, end: duration };
}

function placeView(start, length, duration) {
  start = keep(start, 0, duration - length);
  return { start: start, end: start + length };
}

function zoomView(view, factor, centre, duration) {
  var was = view.end - view.start;
  var length = keep(was * factor, Math.min(CLOSEST, duration), duration);
  return placeView(centre - (centre - view.start) / was * length, length, duration);
}

function moveView(view, seconds, duration) {
  return placeView(view.start + seconds, view.end - view.start, duration);
}

function viewX(time, width, view) {
  return (time - view.start) / (view.end - view.start) * width;
}

function viewTime(x, width, view, duration) {
  if (view.start <= 0 && x <= END_SNAP) return 0;
  if (view.end >= duration && x >= width - END_SNAP) return duration;
  var length = view.end - view.start;
  var steps = length < FINE_BELOW ? 100 : 10;
  return keep(Math.round((view.start + x / width * length) * steps) / steps, view.start, view.end);
}

function viewTicks(view, width) {
  var length = view.end - view.start;
  var step = TICK_STEPS[TICK_STEPS.length - 1];
  for (var i = 0; i < TICK_STEPS.length; i++) {
    if (TICK_STEPS[i] / length * width >= TICK_ROOM) {
      step = TICK_STEPS[i];
      break;
    }
  }
  var out = [];
  for (var t = Math.max(0, Math.ceil(view.start / step - 1e-9)) * step; t <= view.end + 1e-9; t += step) out.push({ time: t, x: viewX(t, width, view) });
  return out;
}

// What a press at x on the strip takes hold of: a side of the frame, the frame ('move'), or
// '' beside it. The sides reach mostly outwards, so that a small frame still has a middle.
function grabStrip(x, width, view, duration) {
  var a = view.start / duration * width;
  var b = Math.max(a + FRAME_LEAST, view.end / duration * width);
  var inwards = Math.min(SIDE_REACH, (b - a) / 4);
  if (x < a - SIDE_REACH || x > b + SIDE_REACH) return '';
  if (x <= a + inwards) return 'start';
  if (x >= b - inwards) return 'end';
  return 'move';
}

// The view while the sound goes on: the next page once it has just left this one.
function pageView(view, at, duration) {
  if (at < view.end || at - view.end >= 1 || view.end >= duration) return view;
  return moveView(view, view.end - view.start, duration);
}

// Where the window opens, as [left, top, right, bottom]: in the middle of the main screen if
// that is where the pointer is, or else above the pointer. Max knows the main screen and the
// bounds of all of them, not each one. 40 pixels are left for the menu bar and the title.
function placeOn(main, all, pointer, size) {
  var there = pointer[0] >= main[0] && pointer[0] < main[2] && pointer[1] >= main[1] && pointer[1] < main[3];
  var on = there ? main : all;
  var left = there ? (main[0] + main[2] - size[0]) / 2 : pointer[0] - size[0] / 2;
  var top = there ? (main[1] + main[3] - size[1]) / 2 : pointer[1] - 40 - size[1];
  left = Math.round(Math.max(on[0], Math.min(left, on[2] - size[0])));
  top = Math.round(Math.max(on[1] + 40, Math.min(top, on[3] - size[1])));
  return [left, top, left + size[0], top + size[1]];
}

if (typeof module !== 'undefined') {
  module.exports = {
    formatTime: formatTime, parseTime: parseTime, timeAt: timeAt, makeRange: makeRange, setEdge: setEdge,
    edgeAt: edgeAt, playSpan: playSpan, buildRows: buildRows, canPair: canPair, toUntick: toUntick,
    importPlan: importPlan, clampScroll: clampScroll,
    CLOSEST: CLOSEST, wholeView: wholeView, zoomView: zoomView, moveView: moveView, viewX: viewX, viewTime: viewTime,
    viewTicks: viewTicks, grabStrip: grabStrip, pageView: pageView, placeOn: placeOn
  };
}
