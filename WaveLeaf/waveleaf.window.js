// WaveLeaf: the window (jsui, ES5). It draws what the device tells it (wl_state) and passes on
// what is done in it (wl_do). Only the view, the scrolling and what is being typed are its own.
// Inlet: messages from the device, levels from Node, and the text box.
// Outlet 0: to the device. Outlet 1: to thispatcher.
autowatch = 1;
inlets = 1;
outlets = 2;
include('waveleaf.logic.js');
include('waveleaf.draw.js');

var SIZE = 10;           // of the text
var SIDE = 262;          // width of the columns left of the waveforms
var STEP = 4;            // one bar of a waveform every so many pixels
var ROW_LEAST = 20;
var ROW_MOST = 40;
var SMALLEST = [780, 274];
var GRAB = 4;            // pixels either side of a range edge that grab it
var STILL = 3;           // pixels; less than this is a click
var POINTS = 512;        // jsui reports wheel travel in points, divided by this

var now = null;          // what the device last told: see windowState() in waveleaf.ui.js
var st = {
  hover: '',
  view: null,            // { start, end } in seconds
  at: 0,                 // where the sound is, or the playhead
  top: 0,                // first visible row
  wheel: 0,              // wheel travel not yet used, in rows
  drag: null,            // while the button is down: { kind, x, ... }
  editing: null,         // what is typed: { what: 'name', ch } or { what: 'start' | 'end' }
  fine: true,            // no levels are being read
  ask: 0,                // counts questions, to tell late answers
  asked: '',             // what the last question was about
  lanes: {},             // lanes[channel] = { view, levels: [0..255] }
  strip: [],
  stripAsked: '',
  open: false,           // the window has been seen
  size: [940, 522],
  low: 0,                // ticks that it has been too small
  placed: false          // it has been given its place
};
var SOLO = [0.5, 0.74, 0.94, 1];           // Live's blue for S, on the display, which is dark in every theme
var SOLO_ON_LIGHT = [0.04, 0.33, 0.56, 1]; // on a light surface
var fields = {};         // where names and times that can be typed were last drawn
var stale = true;        // the stored picture no longer shows what is there
var picture = null;      // what stands still, as an Image
var canvas = null;       // what it is drawn on: { on, w, h }
var theme = '';
var askTask = null;

function tell() {
  outlet.apply(this, [0, 'wl_do'].concat(arrayfromargs(arguments)));
}

function redraw() {
  stale = true;
  mgraphics.redraw();
}

// After this script is (re)loaded: the device tells everything again, if the window is open.
function hello() {
  var tb = this.patcher.getnamed('wlwname');
  if (tb) tb.setboxattr('hidden', 1);
  tell('ready');
}
var helloTask = new Task(hello, this);
helloTask.schedule(300);

// ---------- from the device ----------

function wl_state(text) {
  var s = JSON.parse(decodeURIComponent(String(text)));
  var before = now;
  now = s;
  if (!before || before.id !== s.id) {
    endEdit();
    st.view = wholeView(s.duration);
    st.top = 0;
    st.wheel = 0;
    st.drag = null;
    st.lanes = {};
    st.strip = [];
    st.asked = st.stripAsked = '';
    st.at = s.head;
  }
  if (!s.play) st.at = s.head;
  else if (!before || !before.play || before.play.start !== s.play.start) st.at = s.play.start;
  st.top = Math.max(0, Math.min(st.top, s.rows.length - layout().shown));
  if (st.editing && !stillThere(st.editing)) endEdit();
  follow();
  wantLevels();
  redraw();
}

// The answers to 'where': the pointer, the bounds of all screens, and the main screen. Max
// gives them in any order. A window that is not open yet can't be placed, so this comes just
// after it has opened.
function wl_pointer(x, y) {
  st.pointer0 = [x, y];
  place();
}

function wl_screens() {
  st.screens = arrayfromargs(arguments);
  place();
}

function wl_screen() {
  st.screen = arrayfromargs(arguments);
  place();
}

function place() {
  if (!st.pointer0 || !st.screens || !st.screen) return;
  outlet.apply(this, [1, 'window', 'size'].concat(placeOn(st.screen, st.screens, st.pointer0, st.size)));
  outlet(1, 'window', 'exec');
  st.pointer0 = st.screens = st.screen = null;
}

function wl_at(at) {
  if (!now) return;
  st.at = at;
  if (!st.drag) {
    var page = pageView(st.view, at, now.duration);
    if (page !== st.view) setView(page);
  }
  mgraphics.redraw();
}

// Something was clicked in the device, or it is about to close the window: what is being
// typed still counts.
function wl_commit() {
  commitEdit();
}

// Whether what is being typed is still on screen: the row of the name, or a range.
function stillThere(e) {
  if (e.what !== 'name') return !!now.range;
  for (var i = st.top; i < Math.min(now.rows.length, st.top + layout().shown); i++) if (now.rows[i].ch === e.ch) return true;
  return false;
}

// ---------- levels ----------

function wl_fine(ready) {
  st.fine = !!ready;
  if (st.fine) {
    st.asked = st.stripAsked = '';
    wantLevels();
  }
  redraw();
}

function wl_lane(ask, ch) {
  if (ask !== st.ask) return;
  st.lanes[ch] = { view: st.askedView, levels: arrayfromargs(arguments).slice(2) };
  redraw();
}

function wl_strip(ask) {
  if (ask !== st.stripAsk) return;
  st.strip = arrayfromargs(arguments).slice(1);
  redraw();
}

// Asks for the levels of the rows in view, if they are not there yet. A little later, so that
// a fast scroll asks once.
function wantLevels() {
  if (askTask || !now) return;
  askTask = new Task(function () {
    askTask = null;
    askLevels();
  }, this);
  askTask.schedule(20);
}

function askLevels() {
  if (!now) return;
  var g = layout(), bars = g.lw / STEP, channels = [];
  for (var i = st.top; i < Math.min(now.rows.length, st.top + g.shown); i++) {
    channels.push(now.rows[i].ch);
    if (now.rows[i].right) channels.push(now.rows[i].right);
  }
  var about = [now.id, st.view.start, st.view.end, bars].concat(channels).join(' ');
  if (about !== st.asked && channels.length) {
    st.asked = about;
    st.ask++;
    st.askedView = st.view;
    tell.apply(this, ['lanes', st.ask, st.view.start, st.view.end, bars].concat(channels));
  }
  var strip = now.id + ' ' + g.lw;
  if (strip !== st.stripAsked) {
    st.stripAsked = strip;
    st.stripAsk = ++st.stripCount || (st.stripCount = 1);
    tell('strip', st.stripAsk, Math.floor(g.lw / 3));
  }
}

// The level of a channel at a moment, from the lane that is there: while a new one is on its
// way, the last one is stretched to the new view.
function levelAt(lane, t) {
  var i = Math.floor((t - lane.view.start) / (lane.view.end - lane.view.start) * lane.levels.length + 1e-6);
  return i >= 0 && i < lane.levels.length ? lane.levels[i] : 0;
}

// ---------- the window's size, and whether it is there ----------

var followTask = null;

function follow() {
  if (followTask) return;
  st.open = false;
  followTask = new Task(look, this);
  followTask.interval = 60;
  followTask.repeat();
}

function look() {
  var wind = this.patcher.wind;
  if (!wind.visible) {
    // its red button, unless it is only just opening
    if (st.open) closed();
    return;
  }
  st.open = true;
  if (!st.placed) {
    st.placed = true;
    outlet(1, 'where');
  }
  var l = wind.location, w = l[2] - l[0], h = l[3] - l[1];
  var same = st.seen && w === st.seen[0] && h === st.seen[1];
  st.seen = [w, h];
  if (w < SMALLEST[0] || h < SMALLEST[1]) {
    // once the corner has been let go: the size has been the same for a while
    st.low = same ? st.low + 1 : 0;
    if (st.low >= 4) {
      st.low = 0;
      outlet(1, 'window', 'size', l[0], l[1], l[0] + Math.max(w, SMALLEST[0]), l[1] + Math.max(h, SMALLEST[1]));
      outlet(1, 'window', 'exec');
    }
  } else st.low = 0;
  if (w === st.size[0] && h === st.size[1]) return;
  st.size = [w, h];
  box.setboxattr('presentation_rect', 0, 0, w, h);
  if (!now) return;
  st.top = Math.max(0, Math.min(st.top, now.rows.length - layout().shown));
  commitEdit();
  wantLevels();
  redraw();
}

// Each word to the device is answered at once, so this script forgets the recording last.
function closed() {
  commitEdit();
  if (st.drag && st.drag.moved && st.drag.kind === 'range') tell('ranged');
  st.drag = null;
  tell('closed');
  followTask.cancel();
  followTask = null;
  now = null;
}

function notifydeleted() {
  if (followTask) followTask.cancel();
}

// ---------- the measures ----------

// Where everything is. The panel holds the file line, the strip, the time scale and the rows;
// below it is the row of buttons.
function layout() {
  var W = Math.max(st.size[0], 1), H = Math.max(st.size[1], 1);
  var px = 8, pw = W - 16, py = 6, ph = H - 6 - 38;
  var rows = now ? Math.max(1, now.rows.length) : 1, room = ph - 94;
  var rowH = Math.max(ROW_LEAST, Math.min(ROW_MOST, Math.floor(room / rows * 2) / 2));
  return {
    W: W, H: H, px: px, pw: pw, py: py, ph: ph, lx: px + SIDE, lw: Math.max(STEP, Math.floor((pw - SIDE - 14) / STEP) * STEP),
    stripY: py + 28, stripH: 38, rulerY: py + 71, rulerH: 20, gy: py + 92, room: room, rowH: rowH,
    shown: Math.max(1, Math.min(rows, Math.floor(room / rowH))), fy: H - 29
  };
}

function setView(view) {
  st.view = view;
  wantLevels();
  redraw();
}

function scrollRows(top) {
  top = Math.max(0, Math.min(top, now.rows.length - layout().shown));
  if (top === st.top) return;
  commitEdit();
  st.top = top;
  wantLevels();
  redraw();
}

// ---------- typing ----------

function typeBox() {
  return this.patcher.getnamed('wlwname');
}

function edit(what, ch, value) {
  var tb = typeBox();
  if (!tb || !now.idle) return;
  var onPanel = what === 'name';
  var under = onPanel ? C.panel : C.surface, ink = onPanel ? C.text : C.ctlFg;
  st.editing = { what: what, ch: ch };
  tb.setboxattr('wordwrap', 0);
  tb.setboxattr('autoscroll', 1);
  tb.setboxattr('bgcolor', under[0], under[1], under[2], under[3]);
  tb.setboxattr('textcolor', ink[0], ink[1], ink[2], ink[3]);
  placeType();
  tb.message.apply(tb, ['set'].concat(value.split(' ')));
  tb.setboxattr('hidden', 0);
  tb.message('select');
  redraw();
}

function fieldOf(e) {
  return fields[e.what === 'name' ? 'name' + e.ch : e.what];
}

// The text box stands so that its text is exactly where the interface writes it. The offsets
// are those measured for the device.
function placeType() {
  var f = st.editing && fieldOf(st.editing);
  if (f) typeBox().setboxattr('presentation_rect', f.x - 1.3, f.base - 8.75, f.w + 1.3, 11);
}

// The box answers through text().
function commitEdit() {
  if (!st.editing) return;
  var tb = typeBox();
  if (tb) tb.message('bang');
  endEdit();
}

function endEdit() {
  if (!st.editing) return;
  st.editing = null;
  var tb = typeBox();
  if (tb) tb.setboxattr('hidden', 1);
  redraw();
}

function text() {
  var e = st.editing;
  if (!e) return;
  var value = arrayfromargs(arguments).join(' ').replace(/^\s+|\s+$/g, '');
  endEdit();
  if (e.what === 'name') tell('name', e.ch, encodeURIComponent(value));
  else tell('time', e.what, value);
}

// ---------- drawing ----------

function paint() {
  loadTheme();
  C.dim = mix(C.panel, C.text, 0.62);
  var worn = [C.surface, C.panel, C.text, C.ctlBg, C.ctlFg, C.accent].join();
  if (worn !== theme) stale = true;
  theme = worn;
  var g = mgraphics;
  if (!now || !st.view) {
    onto = g;
    color(C.surface);
    g.rectangle(0, 0, st.size[0], st.size[1]);
    g.fill();
    return;
  }
  // Everything that stands still is drawn into a picture of twice the size, for sharp screens.
  if (stale || !picture) {
    if (!canvas || canvas.w !== st.size[0] || canvas.h !== st.size[1]) {
      giveBack(canvas && canvas.on);
      canvas = { on: new MGraphics(st.size[0] * 2, st.size[1] * 2), w: st.size[0], h: st.size[1] };
      canvas.on.scale(2, 2);
    }
    onto = canvas.on;
    hits = [];
    fields = {};
    drawAll(layout());
    onto = g;
    giveBack(picture);
    picture = new Image(canvas.on);
    stale = false;
    placeType();
  }
  g.save();
  g.scale(0.5, 0.5);
  g.image_surface_draw(picture);
  g.restore();
  onto = g;
  g.select_font_face(FONT);
  g.set_font_size(SIZE);
  drawMoving(layout());
}

// Max doesn't count a picture's memory when it decides to clean up, so it is given back here.
function giveBack(it) {
  if (it && typeof it.freepeer === 'function') it.freepeer();
}

function fill(x, y, w, h, c, alpha) {
  color(c, alpha);
  onto.rectangle(x, y, w, h);
  onto.fill();
}

function drawAll(l) {
  var g = onto;
  g.select_font_face(FONT);
  g.set_font_size(SIZE);
  fill(0, 0, l.W, l.H, C.surface);
  color(C.panel);
  g.rectangle_rounded(l.px, l.py, l.pw, l.ph, 4, 4);
  g.fill();
  var seam = mix(C.panel, [0, 0, 0, 1], 0.55);
  fill(l.px, l.py + 24, SIDE, l.ph - 26, mix(C.panel, C.text, 0.035));

  // the recording
  labelRight(now.meta, l.px + l.pw - 12, l.py + 16, C.dim);
  label(now.file, l.px + 10, l.py + 16, C.text, l.pw - 40 - g.text_measure(now.meta)[0]);
  fill(l.px, l.py + 24, l.pw, 1, seam);

  // zoom, the silent channels, and the whole recording
  var zy = l.py + 38, middle = (st.view.start + st.view.end) / 2;
  button('out', '\u2013', l.px + 10, zy, 22, 18, function () { setView(zoomView(st.view, 1.6, middle, now.duration)); });
  button('in', '+', l.px + 31, zy, 22, 18, function () { setView(zoomView(st.view, 1 / 1.6, middle, now.duration)); });
  button('fit', 'Fit', l.px + 52, zy, 32, 18, function () { setView(wholeView(now.duration)); });
  if (now.silentNote) {
    var nw = g.text_measure(now.silentNote)[0], nx = l.px + SIDE - 12 - nw, ny = l.py + 51;
    var hot = now.silentLink && hit('silent', nx - 4, ny - 11, nw + 8, 16, function () { tell('silent'); });
    label(now.silentNote, nx, ny, hot ? C.text : C.dim);
    if (now.silentLink) fill(nx, ny + 2, nw, 1, hot ? C.dim : C.faint);
  }
  drawStrip(l);
  fill(l.px, l.py + 70, l.pw, 1, seam);

  // one tick for all of them, and the time scale
  hit('all', l.px + 25, l.py + 73, 40, 17, function () { tell('all', now.all === 1 ? 0 : 1); });
  checkbox(l.px + 28, l.py + 76, now.all === 1);
  if (now.all === 2) fill(l.px + 30, l.py + 80, 5, 2, C.accent);
  label('All', l.px + 74, l.py + 84.5, C.dim);
  hit('ruler', l.lx, l.rulerY, l.lw, l.rulerH, startHead);
  g.set_font_size(9);
  var ticks = viewTicks(st.view, l.lw);
  for (var i = 0; i < ticks.length; i++) {
    if (ticks[i].x > l.lw - 28) continue;
    fill(l.lx + ticks[i].x, l.rulerY + l.rulerH - 7, 1, 7, C.faint);
    label(shortTime(ticks[i].time), l.lx + ticks[i].x + 7, l.rulerY + l.rulerH - 5, C.dim);
  }
  g.set_font_size(SIZE);
  fill(l.px, l.py + 91, l.pw, 1, seam);

  drawRows(l);
  fill(l.lx - 1, l.py + 24, 1, l.ph - 26, seam);
  drawScrollbar(l);
  drawWholeName(l);
  drawButtons(l);
}

function shortTime(t) {
  var s = Math.round(t), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60);
  return (h ? h + ':' + pad2(m) : m) + ':' + pad2(s % 60);
}

function inRange(t) {
  return !now.range || (t >= now.range.start && t < now.range.end);
}

function drawStrip(l) {
  var g = onto, d = now.duration, n = Math.floor(l.lw / 3), mid = l.stripY + l.stripH / 2, i, t;
  // one colour after the other: outside the range, then inside
  for (var lit = 0; lit < 2; lit++) {
    color(lit ? mix(C.panel, C.wave, 0.8) : C.waveOff);
    for (i = 0; i < n; i++) {
      t = (i + 0.5) / n * d;
      if (inRange(t) !== !!lit) continue;
      var a = Math.max(0.5, (st.strip.length ? st.strip[Math.floor(i / n * st.strip.length)] : 0) / 255 * l.stripH * 0.42);
      g.rectangle(l.lx + i * 3, mid - a, 2, a * 2);
    }
    g.fill();
  }
  // what is not in view is darker, and what is has a frame
  var x0 = l.lx + st.view.start / d * l.lw, x1 = Math.max(x0 + FRAME_LEAST, l.lx + st.view.end / d * l.lw);
  fill(l.lx, l.stripY, x0 - l.lx, l.stripH, C.panel, 0.62);
  fill(x1, l.stripY, Math.max(0, l.lx + l.lw - x1), l.stripH, C.panel, 0.62);
  color(C.text, 0.75);
  g.set_line_width(1);
  g.rectangle_rounded(x0 + 0.5, l.stripY + 0.5, x1 - x0 - 1, l.stripH - 1, 3, 3);
  g.stroke();
  fill(x0 + 3, mid - 6, 1.5, 12, C.text);
  fill(x1 - 4.5, mid - 6, 1.5, 12, C.text);
  hit('strip', l.lx - 8, l.stripY, l.lw + 16, l.stripH, startStrip);
}

function drawRows(l) {
  var g = onto, i;
  var last = Math.min(now.rows.length, st.top + l.shown);
  var line = mix(C.panel, C.text, 0.1), solo = SOLO;
  if (now.range) {
    var a = Math.max(0, viewX(now.range.start, l.lw, st.view)), b = Math.min(l.lw, viewX(now.range.end, l.lw, st.view));
    if (b > a) fill(l.lx + a, l.gy, b - a, l.shown * l.rowH, C.text, 0.06);
  }
  var bars = { wave: [], still: [], off: [] };
  for (i = st.top; i < last; i++) {
    (function (r, y) {
      var cy = y + l.rowH / 2, alone = now.play && !now.play.all && r.heard;
      if (alone) fill(l.px, y, SIDE, l.rowH, solo, 0.14);
      if (now.idle && r.ring) hit('ring' + r.ch, l.px + 6, y, 19, l.rowH, function () { tell('ring', r.ch); });
      modeIcon(l.px + 8.5, cy - 6.2, !!r.right, r.right ? C.accent : (r.ring ? C.dim : C.faint));
      if (now.idle) hit('tick' + r.ch, l.px + 25, y, 44, l.rowH, function () { tell('tick', r.ch); });
      checkbox(l.px + 28, cy - 5, !!r.on);
      labelRight(r.right ? r.ch + '\u00b7' + r.right : String(r.ch), l.px + 66, cy + 3.5, r.on ? C.dim : C.faint);
      drawName(r, l.px + 74, cy, 88);
      labelRight(r.peak, l.px + 220, cy + 3.5, r.on ? C.dim : C.faint);
      // S
      hit('solo' + r.ch, l.px + 226, y, 26, l.rowH, function (x, py, cmd) { tell('solo', r.ch, cmd ? 1 : 0); });
      color(r.solo || alone ? solo : C.faint);
      g.set_line_width(1);
      g.rectangle_rounded(l.px + 229.5, cy - 6.5, 19, 13, 3, 3);
      if (r.solo) g.fill();
      else g.stroke();
      label('S', l.px + 239 - g.text_measure('S')[0] / 2, cy + 3.5, r.solo ? C.panel : (alone ? solo : C.dim));

      collect(bars, r, r.ch, r.right ? y + l.rowH * 0.27 : cy, l.rowH * (r.right ? 0.22 : 0.42), l);
      if (r.right) collect(bars, r, r.right, y + l.rowH * 0.75, l.rowH * 0.22, l);
      fill(l.px, y + l.rowH - 0.5, l.pw, 0.75, line);
    })(now.rows[i], l.gy + (i - st.top) * l.rowH);
  }
  var kinds = { wave: C.wave, still: mix(C.panel, C.wave, 0.5), off: C.waveOff };
  for (var kind in kinds) {
    color(kinds[kind]);
    for (i = 0; i < bars[kind].length; i++) g.rectangle(bars[kind][i][0], bars[kind][i][1], STEP - 1, bars[kind][i][2]);
    if (bars[kind].length) g.fill();
  }
  hit('lanes', l.lx, l.gy, l.lw, l.shown * l.rowH, startLane);
}

// The bars of one channel, sorted by the colour they have: heard, left out, or not ticked.
function collect(bars, r, ch, mid, half, l) {
  var lane = st.lanes[ch], n = l.lw / STEP, each = (st.view.end - st.view.start) / n;
  for (var i = 0; i < n; i++) {
    var t = st.view.start + (i + 0.5) * each;
    var a = Math.max(0.5, lane ? levelAt(lane, t) / 255 * half : 0);
    var kind = !r.on && !r.heard ? 'off' : (!inRange(t) || (now.play && !r.heard) ? 'still' : 'wave');
    bars[kind].push([l.lx + i * STEP, mid - a, a * 2]);
  }
}

function drawName(r, x, cy, w) {
  var id = 'name' + r.ch;
  var hot = now.idle && hit(id, x - 4, cy - 8, w + 6, 16, function () { edit('name', r.ch, r.name); });
  fields[id] = { x: x, base: cy + 3.5, w: w };
  if (st.editing && st.editing.what === 'name' && st.editing.ch === r.ch) {
    drawField(x - 4, cy - 7.5, w + 6, 15, C.panel);
    return;
  }
  if (hot) fill(x - 4, cy - 7, w + 6, 14, C.text, 0.1);
  label(r.name, x, cy + 3.5, r.on ? C.text : C.dim, w);
}

// A name that is cut, whole, while the pointer is on it. Over what is beside it.
function drawWholeName(l) {
  if (st.editing || st.hover.indexOf('name') !== 0) return;
  for (var i = st.top; i < Math.min(now.rows.length, st.top + l.shown); i++) {
    var r = now.rows[i], f = fields['name' + r.ch];
    if ('name' + r.ch !== st.hover || onto.text_measure(r.name)[0] <= f.w) continue;
    var whole = fit(r.name, l.px + l.pw - 20 - f.x), end = f.x + onto.text_measure(whole)[0] + 8;
    if (end > l.lx) end = l.lx + Math.ceil((end - l.lx) / STEP) * STEP; // between two bars
    var y = l.gy + (i - st.top) * l.rowH + l.rowH / 2;
    fill(f.x - 4, y - 8, end - f.x + 4, 16, mix(C.panel, C.text, 0.13));
    label(whole, f.x, f.base, r.on ? C.text : C.dim);
  }
}

function drawScrollbar(l) {
  var t = thumb(l);
  if (!t) return;
  var hot = hit('scroll', t.x - 4, t.y, 12, t.h, startScroll) || (st.drag && st.drag.kind === 'scroll');
  color(hot ? C.text : C.dim);
  onto.rectangle_rounded(t.x, t.y, 4, t.h, 4, 4);
  onto.fill();
}

function thumb(l) {
  var count = now.rows.length, track = l.shown * l.rowH - 4;
  if (count <= l.shown) return null;
  var h = Math.max(18, track * l.shown / count);
  return { x: l.px + l.pw - 9, y: l.gy + 2 + (track - h) * st.top / (count - l.shown), h: h, travel: track - h, rows: count - l.shown };
}

function drawButtons(l) {
  var g = onto, y = l.fy, base = y + 14, quiet = mix(C.surface, C.ctlFg, 0.62);
  var playing = !!now.play, able = playing || (now.idle && now.what !== 'Nothing ticked');
  button('play', '', l.px, y, 26, 20, function () { tell('play'); }, playing ? 'on' : 'plain', able);
  color(!able ? C.ctlOff : (playing ? C.ctlOnFg : C.ctlFg));
  if (playing) g.rectangle(l.px + 9.5, y + 6.5, 7, 7);
  else {
    g.move_to(l.px + 10, y + 5.5);
    g.line_to(l.px + 17.5, y + 10);
    g.line_to(l.px + 10, y + 14.5);
  }
  g.fill();
  var light = C.surface[0] + C.surface[1] + C.surface[2] > 1.5;
  label(now.what, l.px + 84, base, now.whatKind === 'solo' ? (light ? SOLO_ON_LIGHT : SOLO) : quiet, SIDE - 92);

  // from the right: the import, and where it goes
  var iw = 116, ix = l.px + l.pw - iw;
  button('import', now.phase === 'extracting' ? '' : now.importText, ix, y, iw, 20, function () { tell('import'); }, 'plain', !!now.canImport);
  if (now.phase === 'extracting') {
    fill(ix + 1, y + 1, (iw - 2) * Math.max(0, Math.min(1, now.progress)), 18, mix(C.ctlBg, C.wave, 0.45));
    label(now.importText, ix + (iw - g.text_measure(now.importText)[0]) / 2, y + 13.5, C.ctlFg);
  }
  var px = ix - 24 - 98;
  button('start', 'Start', px, y, 42, 20, function () { tell('place', 0); }, now.cursor ? 'plain' : 'on', !!now.idle);
  button('cursor', 'Playhead', px + 41, y, 57, 20, function () { tell('place', 1); }, now.cursor ? 'on' : 'plain', !!now.idle);
  px -= g.text_measure('Place at')[0] + 7;
  label('Place at', px, base, C.ctlFg);

  // between them: what is going on, or the range
  var room = px - l.lx - 12;
  if (now.phase !== 'idle' || now.statusKind !== 'dim') label(now.status, l.lx, base, now.statusKind === 'bad' ? C.bad : C.ctlFg, room);
  else if (now.range) drawRange(l.lx, base, room, quiet);
  else label(st.fine ? 'Drag across the tracks to choose a range' : 'Reading levels\u2026', l.lx, base, quiet, room);
}

function drawRange(x, base, room, quiet) {
  var g = onto;
  function width(t) { return g.text_measure(t)[0]; }
  function time(which) {
    var t = now.times[which], w = width(t);
    var hot = now.idle && hit('time-' + which, x - 2, base - 12, w + 4, 16, function () { edit(which, 0, t); });
    fields[which] = { x: x, base: base, w: w + 3 };
    if (st.editing && st.editing.what === which) drawField(x - 3, base - 11, w + 7, 15, C.surface);
    else {
      label(t, x, base, C.ctlFg);
      if (hot) fill(x, base + 2, w, 1, quiet);
    }
    x += w;
  }
  time('start');
  label(' \u2013 ', x, base, quiet);
  x += width(' \u2013 ');
  time('end');
  x += 9;
  if (width(now.times.start + ' \u2013 ' + now.times.end + now.times.length + 'Clear') + 28 <= room) {
    label(now.times.length, x, base, quiet);
    x += width(now.times.length) + 10;
  }
  var hot = hit('clear', x - 3, base - 12, width('Clear') + 6, 16, function () { tell('clear'); });
  label('Clear', x, base, hot ? C.ctlFg : quiet);
}

// What moves with the sound, on top of the picture: the bars already heard, the range's
// edges, the playhead and its time.
function drawMoving(l) {
  var g = onto, h = l.shown * l.rowH, n = l.lw / STEP, each = (st.view.end - st.view.start) / n, i;
  if (now.play && st.at > now.play.start) {
    var from = Math.max(0, Math.ceil((now.play.start - st.view.start) / each - 0.5)), to = Math.min(n, Math.ceil((st.at - st.view.start) / each - 0.5));
    color(C.played);
    for (i = st.top; i < Math.min(now.rows.length, st.top + l.shown); i++) {
      var r = now.rows[i], y = l.gy + (i - st.top) * l.rowH;
      if (!r.heard) continue;
      heardBars(r.ch, r.right ? y + l.rowH * 0.27 : y + l.rowH / 2, l.rowH * (r.right ? 0.22 : 0.42), from, to, each, l);
      if (r.right) heardBars(r.right, y + l.rowH * 0.75, l.rowH * 0.22, from, to, each, l);
    }
    g.fill();
  }
  if (now.range) {
    edgeLine(now.range.start, 'start', l, h);
    edgeLine(now.range.end, 'end', l, h);
  }
  var sx = l.lx + st.at / now.duration * l.lw, x = l.lx + viewX(st.at, l.lw, st.view), white = [1, 1, 1, 1];
  fill(Math.min(l.lx + l.lw - 1, sx) - 0.5, l.stripY + 2, 1, l.stripH - 4, white);
  if (x >= l.lx - 0.5 && x <= l.lx + l.lw + 0.5) {
    fill(Math.max(l.lx, Math.min(l.lx + l.lw - 1.2, x - 0.6)), l.gy, 1.2, h, white);
    color(white);
    g.move_to(x - 4.5, l.rulerY + l.rulerH - 7);
    g.line_to(x + 4.5, l.rulerY + l.rulerH - 7);
    g.line_to(x, l.rulerY + l.rulerH);
    g.fill();
  }
  label(formatTime(Math.floor(st.at * 10 + 0.001) / 10, now.duration >= 3600), l.px + 35, l.fy + 14, C.ctlFg);
}

function heardBars(ch, mid, half, from, to, each, l) {
  var lane = st.lanes[ch];
  for (var i = from; i < to; i++) {
    var a = Math.max(0.5, lane ? levelAt(lane, st.view.start + (i + 0.5) * each) / 255 * half : 0);
    onto.rectangle(l.lx + i * STEP, mid - a, STEP - 1, a * 2);
  }
}

function edgeLine(time, which, l, h) {
  var x = viewX(time, l.lw, st.view);
  var w = st.hover === 'edge-' + which || (st.drag && st.drag.edge === which) ? 2 : 1.2;
  if (x >= -0.5 && x <= l.lw + 0.5) fill(l.lx + Math.max(0, Math.min(l.lw - w, x - w / 2)), l.gy, w, h, C.accent);
  fill(l.lx + time / now.duration * l.lw - 0.5, l.stripY + 2, 1, l.stripH - 4, C.accent);
}

// ---------- pointer ----------

function hitAt(x, y) {
  for (var i = hits.length - 1; i >= 0; i--) {
    var h = hits[i];
    if (x >= h.x && x < h.x + h.w && y >= h.y && y < h.y + h.h) return h;
  }
  return null;
}

function onclick(x, y, button, cmd) {
  if (!now) return;
  var h = hitAt(x, y);
  commitEdit();
  tell('touch');
  if (h) h.fn(x, y, cmd);
}

// Max calls this while the button is down, and once more with button 0 for the release.
function ondrag(x, y, down) {
  var d = st.drag;
  if (!d || !now) return;
  if (!d.moved && Math.abs(x - d.x) > STILL) d.moved = true;
  if (!down) st.drag = null;
  d.move(x, y, !down);
  redraw();
}

// The time under the pointer. fine: not rounded to what a range's edge can be.
function timeUnder(x, fine) {
  var l = layout(), t = viewTime(x - l.lx, l.lw, st.view, now.duration);
  if (fine && t > 0 && t < now.duration) t = Math.max(st.view.start, Math.min(st.view.end, Math.round((st.view.start + (x - l.lx) / l.lw * (st.view.end - st.view.start)) * 1000) / 1000));
  return t;
}

function edgeUnder(x) {
  if (!now.range) return '';
  var l = layout();
  var a = Math.abs(x - l.lx - viewX(now.range.start, l.lw, st.view)), b = Math.abs(x - l.lx - viewX(now.range.end, l.lw, st.view));
  if (Math.min(a, b) > GRAB) return '';
  return a < b ? 'start' : 'end';
}

// On a waveform: a click plays from there, a drag chooses a range or moves its edge.
function startLane(x, y) {
  if (!now.idle) return;
  var l = layout(), row = now.rows[st.top + Math.floor((y - l.gy) / l.rowH)], edge = edgeUnder(x);
  var anchor = edge ? now.range[edge === 'start' ? 'end' : 'start'] : timeUnder(x);
  var from = timeUnder(x, true);
  if (edge === 'start') from = now.range.start; // on the line still counts as inside
  st.drag = { kind: 'range', x: x, edge: edge, moved: false, move: function (nx, ny, done) {
    if (this.moved) tell('range', anchor, timeUnder(nx));
    if (!done) return;
    if (this.moved) tell('ranged');
    else if (row) tell('from', row.ch, from);
  } };
}

// On the time scale: the playhead follows the pointer, the sound only once it is let go.
function startHead(x) {
  if (!now.idle) return;
  if (!now.play) tell('head', timeUnder(x, true));
  st.drag = { kind: 'head', x: x, moved: false, move: function (nx, ny, done) {
    if (now.play ? done : this.moved) tell('head', timeUnder(nx, true));
  } };
}

// On the strip: the frame moves the view, its sides zoom, beside it the view jumps there.
function startStrip(x) {
  var l = layout(), d = now.duration, held = grabStrip(x - l.lx, l.lw, st.view, d), least = Math.min(CLOSEST, d);
  if (!held) {
    setView(moveView(st.view, (x - l.lx) / l.lw * d - (st.view.start + st.view.end) / 2, d));
    held = 'move';
  }
  var was = st.view;
  st.drag = { kind: 'strip', x: x, moved: false, move: function (nx) {
    if (!this.moved || !now) return;
    var by = (nx - x) / l.lw * d;
    if (held === 'move') setView(moveView(was, by, d));
    else if (held === 'start') setView({ start: Math.max(0, Math.min(was.start + by, was.end - least)), end: was.end });
    else setView({ start: was.start, end: Math.min(d, Math.max(was.end + by, was.start + least)) });
  } };
}

function startScroll(x, y) {
  var top = st.top;
  st.drag = { kind: 'scroll', x: x, moved: false, move: function (nx, ny) {
    var t = thumb(layout());
    if (t) scrollRows(Math.round(top + (ny - y) / Math.max(1, t.travel) * t.rows));
  } };
}

// Cmd and scrolling zoom around the pointer, sideways moves, up and down goes through the rows.
function onwheel(x, y, dx, dy, cmd) {
  if (!now || st.drag) return;
  var l = layout(), length = st.view.end - st.view.start;
  if (cmd) {
    if (x < l.lx || !dy) return;
    var by = Math.max(-40, Math.min(40, dy * POINTS));
    setView(zoomView(st.view, Math.exp(-by * 0.012), st.view.start + Math.min(1, (x - l.lx) / l.lw) * length, now.duration));
    return;
  }
  if (Math.abs(dx) > Math.abs(dy)) {
    if (x >= l.lx) setView(moveView(st.view, -dx * POINTS / l.lw * length, now.duration));
    return;
  }
  st.wheel -= dy * POINTS / l.rowH;
  var whole = st.wheel > 0 ? Math.floor(st.wheel) : Math.ceil(st.wheel);
  st.wheel -= whole;
  if (whole) scrollRows(st.top + whole);
}

function onidle(x, y) {
  if (!now) return;
  var h = hitAt(x, y), id = h ? h.id : '', pointer = 1, l = layout();
  if (id === 'lanes' && edgeUnder(x)) id = 'edge-' + edgeUnder(x);
  if (id === 'strip') {
    var held = grabStrip(x - l.lx, l.lw, st.view, now.duration);
    if (held === 'start' || held === 'end') pointer = 8;
  }
  if (id.indexOf('edge-') === 0) pointer = 8;
  if (pointer !== st.pointer) {
    st.pointer = pointer;
    try { setcursor(pointer); } catch (e) {}
  }
  if (id === st.hover) return;
  st.hover = id;
  redraw();
}

function onidleout() {
  if (!st.hover) return;
  st.hover = '';
  redraw();
}
