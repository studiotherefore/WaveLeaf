// WaveLeaf: device interface and Live integration (jsui, ES5).
// Inlet: messages from node.script and from the name editor.
// Outlet 0: to node.script. Outlet 1: bang opens the file dialog. Outlet 2: to the player.
// Outlet 3: 'matrix ...' to the player's channel matrix, 'snap 0|1' to its position readout,
// 'keep <text>' to the storage that Live saves with the Set, 'recall' to have it back.
// Outlet 4: to the window: 'window open|close' to the patch, everything else to its script.
autowatch = 1;
inlets = 1;
outlets = 5;
include('waveleaf.logic.js'); // times, ranges and rows: everything that needs no Max calls
include('waveleaf.draw.js');  // colours, text, buttons and marks, shared with the window

var LEFT = 104;      // width of the file column (drop zone and Browse)
var PAD = 8;
var ROW_H = 13;
var GRID_Y = 31;
var NAME_X = 174;
var NAME_W = 80;     // longer names are cut, and shown in full under the pointer
var WAVE_X = 263;
var WAVE_W = 333;    // 111 blocks
var BLOCK = 3;       // one block of a waveform every so many pixels
var LEVEL_RIGHT = 646;
var BAR_X = 651;     // scrollbar
var BAR_W = 4;
var MAX_CH = 32;     // channels listed and imported
var WHEEL_POINTS = 512; // jsui reports wheel travel in points, divided by this
var SILENT = 0.0001; // -80 dBFS

var st = {
  ready: false,
  leaf: 0,        // seconds into the leaf's movement: 0 a grey waveform, LEAF_LENGTH the leaf at rest
  info: null,
  saved: null,    // what the Set remembers, until a recording is loaded: see remember()
  asked: false,   // the engine is fetching the recording that the Set remembers
  sel: [],        // sel[i] true if channel i+1 is selected
  pairs: {},      // pairs[left] = right
  names: {},      // names[channel] = custom name typed by the user
  waves: {},      // waves[channel] = { peak: linear, levels: [0..255] }
  touched: {},    // touched[channel] = true once the user has ticked or unticked it
  silent: {},     // silent[channel] = true once the whole recording is known to be silent there
  checking: 0,    // quiet channels still being read in full
  showSilent: false,
  top: 0,         // first visible row
  wheel: 0,       // wheel travel not yet used, in rows
  range: null,    // { start, end } in seconds, or null for the whole recording
  drag: null,     // while the button is down: { kind: 'scroll', dy } or { kind: 'wave', ch, x, edge, moved }
  edge: '',       // range edge under the pointer: 'start', 'end' or ''
  editing: 0,     // what is being typed: a channel (its name), 'start' or 'end' (a time), or 0
  atCursor: false,
  phase: 'idle',  // idle | extracting | importing
  progress: 0,
  status: 'Starting engine...',
  statusKind: 'dim', // dim: gives way to the range's times. bad, ok, note: stays until the next click
  hover: '',
  hoverX: 0,
  play: null,     // while listening: { ch, start, end, at: seconds in the recording, bound: stops at the range's end,
                  //   from: where the player was last sent to,
                  //   temp: from a temporary file, waiting: for that file, heard,
                  //   t0: clock when it was sent there, still: ticks without movement }
  last: 0,        // last channel listened to
  routes: [],     // channel matrix connections in use: [input, output]
  opened: false,  // the player has a file open: the recording, or a temporary one. Only while listening
  freeAt: 0,      // clock when the player will have let go of the last file
  failed: 0,      // times in a row that this recording did not start directly
  temp: false,    // the player cannot play this recording directly
  window: false,  // the window is open
  id: 0,          // counts recordings, for the window
  solo: {},       // solo[channel] = true: heard instead of the ticked ones. Only with the window
  head: 0,        // where Play begins, in seconds. Always 0 without the window
  far: false,     // a range is being dragged in the window
  settling: false // a new recording is being taken in
};
var job = null;
var stepTask = null;
var pendingOutputs = [];
var told = '';           // what the window was last told
var HINT = 'Click to listen. Drag to choose a range.';
var DRAG_FROM = 3;       // pixels; less than this is a click
var timeBoxes = {};      // where the bottom row last drew the start and end times
var playTask = null;
var startTask = null;    // a start that waits for the player to let go of the last file

// ---------- messages from node.script ----------

// follows: 1 if the engine sends the recording it had by itself, after a reload of this script.
function wl_ready(follows) {
  if (!st.ready) playLeaf(0);
  if (!st.ready && !st.window) outlet(4, 'window', 'close'); // left open when this script was reloaded
  st.ready = true;
  if (follows) st.asked = true;
  if (st.info) {
    // The answer to this script's own start can come after a Set has brought its recording
    // back. That file is then sent once more, and what has been chosen in it stays.
    if (follows) st.saved = savedState();
    return;
  }
  if (!st.saved) setStatus('', 'dim');
  outlet(3, 'recall');
  fetchSaved();
}

// ---------- what the Set remembers ----------
// Where the recording is and every choice made in it, as one word of text in a stored
// parameter. The audio is not in it. Copies and presets of the device carry it too, and
// Undo in Live goes back through it.

var kept = '';        // the text last stored or given back
var keepTask = null;

// Called on every drawing, so nothing that can be seen is missed. Stores a little later,
// and only what is new.
function remember() {
  if (keepTask || !st.info || st.asked) return;
  keepTask = new Task(function () {
    keepTask = null;
    if (!st.info || st.asked) return;
    if (st.drag || st.far) {
      remember();
      return;
    }
    var text = savedText();
    if (text === kept) return;
    kept = text;
    outlet(3, 'keep', text);
  }, this);
  keepTask.schedule(400);
}

function savedState() {
  var ticks = {}; // only those set by hand: the silent ones are found again
  for (var ch in st.touched) if (st.touched[ch]) ticks[ch] = st.sel[ch - 1] ? 1 : 0;
  return {
    v: 1, path: st.info.path, channels: st.info.channelCount, duration: st.info.duration,
    names: st.names, ticks: ticks, pairs: st.pairs, range: st.range, cursor: st.atCursor ? 1 : 0
  };
}

function savedText() {
  return encodeURIComponent(JSON.stringify(savedState()));
}

// From the storage: when the Set opens, when asked, after every 'keep', and when Undo, Redo
// or a preset puts another text there.
function wl_restore(text) {
  text = text ? String(text) : '';
  if (text === kept) return;
  var s = null;
  try {
    s = JSON.parse(decodeURIComponent(text));
  } catch (e) {}
  if (!s || s.v !== 1 || !s.path) s = null;
  if (!st.info) {
    if (!s) return;
    kept = text;
    st.saved = s;
    fetchSaved();
    return;
  }
  kept = text;
  if (st.phase !== 'idle') { // an import is running: what is on screen is stored again
    refresh();
    return;
  }
  if (keepTask) keepTask.cancel();
  keepTask = null;
  endEdit();
  if (!s) unload();
  else if (s.path === st.info.path && isLoaded(s)) goBackTo(s);
  else fetch(s);
}

// Undone to before there was a recording.
function unload() {
  stopPreview();
  closeWindow();
  st.info = null;
  st.saved = null;
  st.drag = null;
  st.range = null;
  setStatus('', 'dim');
}

// Other choices in the recording on screen. What is playing goes on, if it is still the same.
function goBackTo(s) {
  var before = savedState();
  if (JSON.stringify([before.pairs, before.range]) !== JSON.stringify([s.pairs, s.range])) stopPreview();
  choose(s);
  var off = toUntick(channelList(), st.touched);
  for (var i = 0; i < off.length; i++) st.sel[off[i] - 1] = false;
  kept = savedText(); // nothing new to store: that would be a new step, and end Redo
  rowsChanged();
}

function fetchSaved() {
  if (st.ready && st.saved && !st.info && !st.asked) fetch(st.saved);
}

function fetch(s) {
  st.saved = s;
  st.asked = true;
  setStatus('Opening ' + fileOf(st.saved.path) + '...', 'dim');
  outlet(0, 'inspect', st.saved.path);
}

function fileOf(path) {
  return String(path).split(/[\\\/]/).pop();
}

// The recording has been loaded: if it is the one the Set remembers, also when found in
// another place, everything is as it was.
function applySaved() {
  var s = st.saved;
  st.saved = null;
  st.asked = false;
  if (s && isLoaded(s)) choose(s);
}

function isLoaded(s) {
  return fileOf(s.path) === st.info.fileName && s.channels === st.info.channelCount && Math.abs(s.duration - st.info.duration) <= 0.01;
}

// Makes the choices in s, and no others.
function choose(s) {
  var ch;
  st.pairs = {};
  st.names = {};
  st.touched = {};
  for (ch = 1; ch <= channelCount(); ch++) st.sel[ch - 1] = true;
  for (ch in s.pairs) if (s.pairs[ch] <= channelCount()) st.pairs[ch] = s.pairs[ch];
  for (ch in s.names) st.names[ch] = String(s.names[ch]);
  for (ch in s.ticks) {
    st.touched[ch] = true;
    st.sel[ch - 1] = !!s.ticks[ch];
  }
  st.range = s.range ? makeRange(s.range.start, s.range.end, st.info.duration) : null;
  st.atCursor = !!s.cursor;
}

function wl_info(text) {
  var info = JSON.parse(decodeURIComponent(String(text)));
  info.channels = [].concat(info.channels || []);
  info.pairs = [].concat(info.pairs || []);
  info.warnings = [].concat(info.warnings || []);
  st.settling = true;
  st.info = info;
  st.id++;
  st.solo = {};
  st.head = 0;
  st.far = false;
  st.sel = [];
  st.pairs = {};
  st.names = {};
  st.waves = {};
  st.touched = {};
  st.silent = {};
  st.checking = 0;
  st.showSilent = false;
  st.top = 0;
  st.wheel = 0;
  st.drag = null;
  st.range = null;
  st.last = 0;
  endEdit();
  stopPreview();
  outlet(3, 'matrix', 'clear');
  outlet(3, 'snap', 0);
  st.routes = [];
  st.temp = false;
  st.failed = 0;
  var i;
  for (i = 0; i < channelCount(); i++) st.sel.push(true);
  for (i = 0; i < info.pairs.length; i++) {
    if (info.pairs[i] && info.pairs[i].left && info.pairs[i].right <= channelCount()) st.pairs[info.pairs[i].left] = info.pairs[i].right;
  }
  applySaved();
  st.phase = 'idle';
  st.settling = false;
  if (info.channelCount > MAX_CH) setStatus('Only the first ' + MAX_CH + ' can be imported.', 'bad');
  else if (info.warnings.length && info.warnings[0]) setStatus(String(info.warnings[0]), 'bad');
  else setStatus(HINT, 'dim');
  playLeaf(LEAF_FROM);
}

// wl_wave <channel> <peak> <level 0..255> ...
function wl_wave() {
  var a = arrayfromargs(arguments);
  st.waves[a[0]] = { peak: a[1], levels: a.slice(2) };
  refresh();
}

// wl_waves_done <n>: every channel's levels are here. n quiet channels are still being
// read in full; until wl_checked arrives they may turn out to have sound.
function wl_waves_done(n) {
  if (!st.info) return;
  st.checking = n || 0;
  if (st.checking) {
    refresh();
    return;
  }
  var quiet = [];
  for (var ch = 1; ch <= channelCount(); ch++) if (st.waves[ch] && st.waves[ch].peak < SILENT) quiet.push(ch);
  settleSilent(quiet);
}

// wl_checked <channel> ...: the check is over, and these channels are silent throughout.
function wl_checked() {
  if (!st.info) return;
  st.checking = 0;
  settleSilent(arrayfromargs(arguments));
}

function settleSilent(channels) {
  var i;
  for (i = 0; i < channels.length; i++) st.silent[channels[i]] = true;
  var off = toUntick(channelList(), st.touched);
  for (i = 0; i < off.length; i++) st.sel[off[i] - 1] = false;
  if (off.length && channelCount() <= VISIBLE_ROWS && st.phase === 'idle' && st.statusKind === 'dim') {
    setStatus(off.length + (off.length === 1 ? ' silent channel' : ' silent channels') + ' unticked.', 'dim');
  }
  rowsChanged();
}

function wl_error() {
  cancelSteps();
  stopPreview();
  st.temp = false;
  st.failed = 0;
  st.phase = 'idle';
  st.asked = false;
  setStatus(arrayfromargs(arguments).join(' '), 'bad');
}

function wl_progress(p) {
  if (st.phase !== 'extracting') return;
  st.progress = p;
  refresh();
}

function wl_output(text) {
  pendingOutputs.push(JSON.parse(decodeURIComponent(String(text))));
}

function wl_done(text) {
  var result = JSON.parse(decodeURIComponent(String(text)));
  result.outputs = pendingOutputs;
  pendingOutputs = [];
  guarded(function () { startImport(result); });
}

// ---------- helpers ----------

function setStatus(text, kind) {
  st.status = text;
  st.statusKind = kind || 'dim';
  refresh();
}

function first(v) {
  return v instanceof Array ? v[0] : v;
}

function partnerOf(ch) {
  // the left channel of the pair this channel is the right half of, or 0
  for (var k in st.pairs) if (st.pairs[k] === ch) return parseInt(k, 10);
  return 0;
}

function channelCount() {
  return st.info ? Math.min(st.info.channels.length, MAX_CH) : 0;
}

// The channel list as waveleaf.logic.js takes it.
function channelList() {
  return { count: channelCount(), pairs: st.pairs, sel: st.sel, silent: st.silent, showSilent: st.showSilent };
}

// Tracks an import would make.
function selectedCount() {
  var plan = importPlan(channelList());
  return plan.channels.length - plan.pairs.length;
}

function formatDuration(s) {
  var m = Math.floor(s / 60);
  var r = Math.floor(s - m * 60);
  return m + ':' + (r < 10 ? '0' : '') + r;
}

function displayName(ch) {
  if (st.names[ch]) return st.names[ch];
  var info = st.info;
  // a pair has the name the recorder gave it, or else that of its upper channel
  for (var p = 0; st.pairs[ch] && p < info.pairs.length; p++) {
    if (info.pairs[p] && info.pairs[p].left === ch && info.pairs[p].right === st.pairs[ch]) return info.pairs[p].name;
  }
  return info.channels[ch - 1].name;
}

function size() {
  return [box.rect[2] - box.rect[0], box.rect[3] - box.rect[1]];
}

// The channels with a row in the list. Only VISIBLE_ROWS of them, from st.top, are on screen.
function displayRows() {
  return buildRows(channelList()).rows;
}

// Where a channel is on screen (0 to VISIBLE_ROWS - 1), or -1.
function slotOf(ch) {
  var rows = displayRows();
  for (var i = st.top; i < rows.length && i < st.top + VISIBLE_ROWS; i++) if (rows[i] === ch) return i - st.top;
  return -1;
}

// Positions within the row drawn in a slot. The numbers have room for a pair such as 13 and 14 (25 px).
function cell(slot) {
  return {
    y: GRID_Y + slot * ROW_H, iconX: LEFT + 4, boxX: LEFT + 23, numRight: LEFT + 62, nameX: NAME_X, nameW: NAME_W,
    waveX: WAVE_X, waveW: WAVE_W, dbRight: LEVEL_RIGHT
  };
}

// Rows were added or removed: keep the scroll position and the name editor in step.
function rowsChanged() {
  mixChanged();
  st.top = clampScroll(st.top, displayRows().length);
  placeEditor();
  refresh();
}

// Moves the list so that this row is the first on screen.
function scrollTo(row) {
  row = clampScroll(row, displayRows().length);
  if (row === st.top) return;
  commitEdit();
  st.top = row;
  refresh();
}

// ---------- typing names and times (a textedit box moved over the clicked text) ----------

function nameBox() {
  return this.patcher.getnamed('wlname');
}

function beginEdit(ch) {
  if (st.phase !== 'idle' || !st.info) return;
  commitEdit();
  if (!nameBox()) return;
  openEditor(ch, displayName(ch));
  setStatus('Type a name and press Return.', 'dim');
}

// which: 'start' or 'end'
function beginTimeEdit(which) {
  if (st.phase !== 'idle' || !st.range || !nameBox()) return;
  commitEdit();
  openEditor(which, timeText(st.range[which]));
}

function openEditor(what, value) {
  var tb = nameBox();
  var onSurface = what === 'start' || what === 'end';
  st.editing = what;
  // one line, which scrolls when there is more to type than fits
  tb.setboxattr('wordwrap', 0);
  tb.setboxattr('autoscroll', 1);
  var under = onSurface ? C.surface : C.panel, ink = onSurface ? C.ctlFg : C.text;
  tb.setboxattr('bgcolor', under[0], under[1], under[2], under[3]);
  tb.setboxattr('textcolor', ink[0], ink[1], ink[2], ink[3]);
  placeEditor();
  tb.message.apply(tb, ['set'].concat(value.split(' ')));
  tb.setboxattr('hidden', 0);
  tb.message('select');
  refresh();
}

// Where the text box goes so that its text stands exactly where the interface writes the same
// text, with its baseline at `base`. Measured in Live: the box starts its text 1.3 to the
// right of its edge, and its letters stand 8.75 below its top.
function typeAt(x, base, right) {
  var origin = box.getboxattr('presentation_rect');
  nameBox().setboxattr('presentation_rect', origin[0] + x - 1.3, origin[1] + base - 8.75, right - x + 1.3, 11);
}

// Puts the editor over what it edits, or closes it if that row is no longer on screen.
function placeEditor() {
  var tb = nameBox();
  if (!st.editing || !tb) return;
  var t = timeBoxes[st.editing];
  if (t) {
    typeAt(t.x, t.y + 11.5, t.x + t.w + 1);
    return;
  }
  var slot = slotOf(st.editing);
  if (slot < 0) {
    commitEdit();
    return;
  }
  var g = cell(slot);
  typeAt(g.nameX, g.y + 10, g.waveX - 5); // never over the waveform
}

function commitEdit() {
  // Ask the textedit for its text; it answers through text() below.
  if (!st.editing) return;
  var tb = nameBox();
  if (tb) tb.message('bang');
  endEdit();
}

function endEdit() {
  st.editing = 0;
  var tb = nameBox();
  if (tb) tb.setboxattr('hidden', 1);
}

// from the textedit: "text <what was typed>" on Return or bang
function text() {
  if (!st.editing) return;
  var ch = st.editing;
  var value = arrayfromargs(arguments).join(' ').replace(/^\s+|\s+$/g, '');
  endEdit();
  if (ch === 'start' || ch === 'end') setTime(ch, value);
  else {
    setName(ch, value);
    setStatus(HINT, 'dim');
  }
}

// A name as typed; none brings back the recorder's.
function setName(ch, value) {
  if (value && value !== displayName(ch)) st.names[ch] = value;
  else if (!value) delete st.names[ch];
  refresh();
}

// which: 'start' or 'end'. Something that can't be is ignored.
function setTime(which, value) {
  var seconds = parseTime(value);
  var range = seconds === null || !st.range ? null : setEdge(st.range, which, seconds, st.info.duration);
  if (range) {
    newRange(range.start, range.end);
    rangeChanged();
  }
  refresh();
}

// ---------- listening ----------

var FULL = 0.9999999;    // full level; a decimal, so Max does not receive an integer
// Counted in timer ticks of 0.1 s, not by the clock: when Live is held up, the timer waits too.
var NO_START = 5;        // no movement for this long: play from a temporary file
var NO_MOVE = 10;        // no movement for this long later on: playback is over
var LET_GO_MS = 100;     // a stop takes up to 34 ms in Live, and would end a new start that comes sooner
var MAX_FAILED = 2;      // no start this often in a row: the player cannot play the recording

function clock() {
  return new Date().getTime();
}

// The recording is only open while it plays, so that a recorder's card can be ejected. It also
// means that a file which cannot be opened is silent: the player would go on with the last one.
function openFile(file) {
  outlet(2, 'open', file);
  st.opened = true;
}

function closeFile() {
  if (!st.opened) return;
  outlet(2, 'fclose');
  st.opened = false;
  st.freeAt = clock() + LET_GO_MS;
}

function letGo() {
  cancelStart();
  outlet(2, 0);
  st.freeAt = clock() + LET_GO_MS;
  closeFile();
}

function cancelStart() {
  if (startTask) startTask.cancel();
  startTask = null;
}

// Starts what p stands for with fn, now or as soon as the player has let go of the last file.
function whenFree(p, fn) {
  cancelStart();
  p.waiting = true;
  var start = function () {
    startTask = null;
    p.waiting = false;
    p.t0 = clock();
    p.still = 0;
    fn();
  };
  var left = st.freeAt - clock();
  if (left <= 0) {
    start();
    return;
  }
  startTask = new Task(start, this);
  startTask.schedule(left);
}

// Sends these of the player's channels (from 0) to the left and right outputs, and no
// others: want is [[input, output], ...], added up at this level.
function route(want, level) {
  var i, j;
  for (i = 0; i < st.routes.length; i++) {
    var old = st.routes[i], stays = false;
    for (j = 0; j < want.length; j++) if (want[j][0] === old[0] && want[j][1] === old[1]) stays = true;
    if (!stays) outlet(3, 'matrix', old[0], old[1], 0, 10);
  }
  for (i = 0; i < want.length; i++) outlet(3, 'matrix', want[i][0], want[i][1], level, 10);
  st.routes = want;
}

// The channels that head the tracks to import, also those out of sight.
function tickedRows() {
  var rows = [];
  for (var ch = 1; ch <= channelCount(); ch++) if (st.sel[ch - 1] && !leftOf(ch, st.pairs)) rows.push(ch);
  return rows;
}

// The channels that head the tracks with a solo.
function soloRows() {
  var rows = [];
  for (var ch = 1; ch <= channelCount(); ch++) if (st.solo[ch] && !leftOf(ch, st.pairs)) rows.push(ch);
  return rows;
}

// What the play button plays: the tracks with a solo, or else every ticked one.
function mixRows() {
  var solo = soloRows();
  return solo.length ? solo : tickedRows();
}

// Whether this row is part of what plays now.
function heardRow(ch) {
  if (!st.play) return false;
  return st.play.all ? mixRows().indexOf(ch) >= 0 : st.play.ch === ch;
}

// Sends what p stands for to the outputs: one row at full level, or every ticked row.
function routeRows(p) {
  var rows = p.all ? mixRows() : [p.ch];
  var want = [];
  for (var i = 0; i < rows.length; i++) want.push([rows[i] - 1, 0], [(st.pairs[rows[i]] || rows[i]) - 1, 1]);
  route(want, p.all ? mixLevel(rows, p.start / st.info.duration, p.end / st.info.duration) : FULL);
}

// How far the rows have to be turned down, played together over this part of the recording
// (0 to 1), so that they cannot go over: their highest levels at any moment, added up.
function mixLevel(rows, from, to) {
  if (rows.length < 2) return FULL;
  var most = 1;
  for (var side = 0; side < 2; side++) {
    var sums = [];
    for (var i = 0; i < rows.length; i++) {
      var wv = st.waves[side ? st.pairs[rows[i]] || rows[i] : rows[i]];
      if (!wv) continue;
      var n = wv.levels.length;
      for (var b = Math.floor(from * n); b < Math.min(n, Math.ceil(to * n)); b++) {
        // the levels are steps on a 48 dB scale, so half a step is added
        if (wv.levels[b]) sums[b] = (sums[b] || 0) + Math.pow(10, ((wv.levels[b] + 0.5) / 255 * 48 - 48) / 20);
        if (sums[b] > most) most = sums[b];
      }
    }
  }
  return most > 1 ? 1 / most : FULL;
}

function playingText() {
  var rows = mixRows();
  if (!st.play.all) return 'Playing ' + displayName(st.play.ch);
  return rows.length === 1 ? 'Playing ' + displayName(rows[0]) : (soloRows().length ? 'Playing ' : 'Playing all ') + rows.length + ' tracks';
}

// Ticks or pairs were changed: what the play button started follows, without starting again.
function mixChanged() {
  var p = st.play;
  if (!p || !p.all) return;
  if (!mixRows().length) {
    stopPreview();
    return;
  }
  if (!p.waiting) routeRows(p);
  if (st.statusKind === 'dim') setStatus(playingText(), 'dim');
}

// A click on a channel's waveform: that channel from there. The same in the app.
function playFrom(ch, at) {
  if (st.phase !== 'idle' || !st.info) return;
  commitEdit();
  var length = st.info.duration;
  startPlay(ch, playSpan(st.range, Math.max(0, Math.min(at, length - MIN_RANGE)), length));
}

// The play button: every ticked channel together, from the playhead or over the range, or stop.
function playRange() {
  if (st.phase !== 'idle' || !st.info) return;
  commitEdit();
  if (st.play) {
    stopPreview();
    return;
  }
  if (!mixRows().length) return;
  var length = st.info.duration, at = st.head;
  if (st.range && (at < st.range.start || at >= st.range.end)) at = st.range.start;
  else if (at > length - MIN_RANGE) at = 0;
  startPlay(0, playSpan(st.range, at, length));
}

// Which one channel to play where all together is not possible.
function channelToPlay() {
  if (soloRows().length) return soloRows()[0];
  var rows = displayRows();
  var last = leftOf(st.last, st.pairs) || st.last;
  var ticked = 0;
  for (var i = 0; i < rows.length; i++) {
    if (rows[i] === last) return last;
    if (!ticked && st.sel[rows[i] - 1]) ticked = rows[i];
  }
  return ticked || rows[0] || 1;
}

// ch: the channel to play, or 0 for every ticked one.
function startPlay(ch, span) {
  cancelStart();
  if (st.play && (st.temp || st.play.temp)) letGo(); // another file is next
  if (ch) st.last = ch;
  if (st.window) {
    st.head = span.start; // where it goes back to
    rest(1);
  }
  st.play = { ch: ch, all: !ch, from: span.start, start: span.start, end: span.end, at: span.start, bound: endsWithRange(span), temp: st.temp, waiting: true, heard: false, t0: clock(), still: 0 };
  setStatus(playingText(), 'dim');
  if (st.temp) {
    askForPreview();
  } else {
    var p = st.play;
    whenFree(p, function () {
      routeRows(p);
      outlet(3, 'snap', 1);
      if (!st.opened) openFile(st.info.playPath);
      outlet(2, 'seek', p.start * 1000, p.end * 1000);
    });
  }
  if (playTask) playTask.cancel();
  playTask = new Task(playTick, this);
  playTask.interval = 100;
  playTask.repeat();
}

function endsWithRange(span) {
  return !!st.range && span.start >= st.range.start && span.start < st.range.end;
}

// The range was moved or cleared: what is playing carries on to its new end, or stops if
// that has passed. Listening outside the range is not affected.
function rangeChanged() {
  var p = st.play;
  if (!p) return;
  var inside = endsWithRange({ start: p.at });
  if (!inside && !p.bound) return;
  var end = st.range ? st.range.end : st.info.duration;
  p.bound = !!st.range;
  if (end === p.end) return;
  if (p.at >= end) {
    stopPreview();
    return;
  }
  p.end = end;
  p.from = p.at;
  p.t0 = clock();
  p.still = 0;
  if (p.temp) {
    // the temporary file holds the old stretch: ask for another
    p.start = p.at;
    p.waiting = true;
    p.heard = false;
    letGo();
    askForPreview();
  } else if (!p.waiting) {
    outlet(2, 'seek', p.at * 1000, end * 1000);
  }
}

// A temporary file holds one channel or pair, so where all were to play it is one of them.
function askForPreview() {
  if (st.play.all) {
    st.play.all = false;
    st.play.only = true;
    st.play.ch = channelToPlay();
    setStatus('This file plays one at a time: ' + displayName(st.play.ch), 'note');
  }
  outlet(0, 'preview', st.play.ch, st.pairs[st.play.ch] || 0, st.play.start, st.play.end);
}

// wl_preview <channel> <start> <seconds> <path...>: the temporary file asked for is ready.
function wl_preview() {
  var a = arrayfromargs(arguments);
  var p = st.play;
  if (!p || !p.temp || !p.waiting || p.ch !== a[0] || Math.abs(p.start - a[1]) > 0.001) return; // no longer wanted
  if (p.end - p.start > a[2] + 0.01) {
    p.end = p.start + a[2];
    setStatus(p.only ? 'Only ' + displayName(p.ch) + ', 30 seconds at most.' : 'Limited to 30 seconds ' + (st.temp ? 'for this file.' : 'this time.'), 'note');
  }
  whenFree(p, function () {
    route([[0, 0], [1, 1]], FULL);
    outlet(3, 'snap', 1);
    openFile(a.slice(3).join(' '));
    outlet(2, 'seek', 0, a[2] * 1000);
  });
}

// The player's position in the file it is playing, in milliseconds. 0 when nothing plays.
function wl_playpos(ms) {
  var p = st.play;
  if (!p || p.waiting) return;
  var at = ms / 1000 + (p.temp ? p.start : 0);
  if (at <= p.start || at > p.end) return;
  if (at > p.from + (clock() - p.t0) / 1000 + 0.5) return; // still from what was playing before
  p.at = at;
  p.heard = true;
  p.still = 0;
  if (!p.temp) st.failed = 0;
  if (st.window) outlet(4, 'wl_at', at);
  mgraphics.redraw();
}

function playTick() {
  var p = st.play;
  if (!p || p.waiting) return;
  p.still++;
  if (p.heard) {
    if (p.still >= NO_MOVE) stopPreview();
  } else if (p.still >= NO_START) {
    if (p.temp) {
      // nothing moves at all, so the recording was not to blame
      stopPreview();
      st.temp = false;
      st.failed = 0;
      setStatus('No sound from Live. Is audio on?', 'bad');
      return;
    }
    // Use a temporary file for this once. A slow disk may be all it was, so the recording
    // gets another try next time; after that, temporary files are used from the start.
    p.temp = p.waiting = true;
    st.failed++;
    st.temp = st.failed >= MAX_FAILED;
    letGo();
    askForPreview();
  }
}

function stopPreview() {
  if (!st.play) return;
  letGo();
  endPlay();
}

function endPlay() {
  if (playTask) playTask.cancel();
  playTask = null;
  cancelStart();
  closeFile();
  st.play = null;
  if (st.window) rest(0);
  outlet(3, 'snap', 0);
  if (st.statusKind === 'dim' || st.statusKind === 'note') setStatus(HINT, 'dim');
  else refresh();
}

// from the player: playback reached its end, or was stopped
function wl_playdone() {
  var p = st.play;
  if (!p || p.waiting) return;
  // Too early: the end of the previous one. Very short plays are over sooner than that.
  if (clock() - p.t0 < Math.min(150, (p.end - p.from) * 500)) return;
  endPlay();
}

// ---------- the range ----------

function timeText(seconds) {
  return formatTime(seconds, st.info.duration >= 3600);
}

// The range between two times. In the window the playhead goes to its beginning.
function newRange(a, b) {
  st.range = makeRange(a, b, st.info.duration);
  if (st.window && !st.play) st.head = st.range.start;
}

function clearRange() {
  if (st.phase !== 'idle') return;
  st.range = null;
  st.edge = '';
  rangeChanged();
  refresh();
}

// A press on a channel's waveform: a drag chooses or changes the range, a click plays.
function startWave(ch, x) {
  st.drag = { kind: 'wave', ch: ch, x: x, edge: edgeAt(x, st.range, WAVE_X, WAVE_W, st.info.duration), moved: false };
}

function dragWave(x) {
  var d = st.drag;
  var length = st.info.duration;
  if (!d.moved) {
    if (Math.abs(x - d.x) <= DRAG_FROM) return;
    d.moved = true;
    // the point that stays: the other edge, or where the drag began
    d.anchor = d.edge ? st.range[d.edge === 'start' ? 'end' : 'start'] : timeAt(d.x, WAVE_X, WAVE_W, length);
  }
  newRange(d.anchor, timeAt(x, WAVE_X, WAVE_W, length));
  refresh();
}

function dropWave() {
  var d = st.drag;
  if (d.moved) {
    rangeChanged();
    return;
  }
  // Edges are rounded to 0.1 s, clicks are not. A click on the start line still counts as inside.
  var at = timeAt(d.x, WAVE_X, WAVE_W, st.info.duration, 1000);
  if (st.range && at < st.range.start && timeAt(d.x, WAVE_X, WAVE_W, st.info.duration) >= st.range.start) at = st.range.start;
  playFrom(d.ch, at);
}

// ---------- the window ----------
// It draws what it is told here and answers with what was done in it. The state stays in this
// script, and nothing may wait for a drawing: the device may be out of sight.

// After every change: draws, stores the choices with the Set, and tells the window.
function refresh() {
  mgraphics.redraw();
  remember();
  tellWindow();
}

function tellWindow() {
  if (!st.window || !st.info || st.settling) return;
  var text = encodeURIComponent(JSON.stringify(windowState()));
  if (text === told) return;
  told = text;
  outlet(4, 'wl_state', text);
}

// Everything the window shows, ready to draw. Where the sound is comes separately, as wl_at.
function windowState() {
  var list = channelList(), heads = displayRows(), mix = mixRows(), solo = soloRows(), rows = [], ticks = 0;
  for (var i = 0; i < heads.length; i++) {
    var ch = heads[i], on = !!st.sel[ch - 1];
    if (on) ticks++;
    rows.push({
      ch: ch, right: st.pairs[ch] || 0, name: displayName(ch), on: on ? 1 : 0, ring: canPair(ch, list) ? 1 : 0, peak: peakText(ch),
      solo: st.solo[ch] ? 1 : 0, heard: (st.play && !st.play.all ? st.play.ch === ch : mix.indexOf(ch) >= 0) ? 1 : 0, quiet: rowSilent(ch, list) ? 1 : 0
    });
  }
  var what = mix.length === 1 ? displayName(mix[0]) : 'All ' + mix.length + ' tracks', kind = '';
  if (st.play && !st.play.all) {
    what = 'Only ' + displayName(st.play.ch);
    kind = 'solo';
  } else if (solo.length) {
    var names = [];
    for (i = 0; i < solo.length; i++) names.push(displayName(solo[i]));
    what = 'Solo: ' + names.join(', ');
    kind = 'solo';
  } else if (!mix.length) what = 'Nothing ticked';
  var r = st.range, length = r ? r.end - r.start : 0;
  return {
    id: st.id, file: st.info.fileName, meta: detailsText(st.info), duration: st.info.duration, rows: rows,
    all: !ticks ? 0 : (ticks === rows.length ? 1 : 2), silentNote: silentText(), silentLink: st.checking ? 0 : 1,
    range: r ? { start: r.start, end: r.end } : null,
    times: r ? { start: timeText(r.start), end: timeText(r.end), length: length < 60 ? length.toFixed(1) + ' s' : timeText(length) } : null,
    head: st.head, play: st.play ? { start: st.play.start, end: st.play.end, all: st.play.all ? 1 : 0 } : null, what: what, whatKind: kind,
    cursor: st.atCursor ? 1 : 0, phase: st.phase, progress: st.progress, status: st.status, statusKind: st.statusKind,
    importText: importText(), canImport: canImport() ? 1 : 0, idle: st.phase === 'idle' ? 1 : 0
  };
}

function openWindow() {
  if (st.window || !st.info) return;
  st.window = true;
  told = '';
  refresh(); // first, so that it opens with everything in it
  outlet(4, 'window', 'open');
  outlet(0, 'window', 1);
  if (st.play) rest(1);
}

function closeWindow() {
  if (!st.window) return;
  outlet(4, 'wl_commit');
  outlet(4, 'window', 'close');
  windowClosed();
}

// The device can show neither a solo nor the playhead, so both end with the window. A solo
// that plays stops; other sound goes on.
function windowClosed() {
  if (!st.window) return;
  st.window = false; // first, so that nothing more is told to it
  if (st.play && st.play.all && soloRows().length) stopPreview();
  if (st.far) rangeChanged();
  st.far = false;
  st.solo = {};
  st.head = 0;
  outlet(0, 'window', 0);
  refresh();
}

// Reading fine levels gives way to listening: a slow disk would start too late otherwise.
function rest(on) {
  outlet(0, 'rest', on);
}

// S: this track instead of the ticked ones. add: together with those that have it already.
function toggleSolo(ch, add) {
  if (st.phase !== 'idle') return;
  var single = st.play && !st.play.all;
  if (add) {
    if (st.solo[ch]) delete st.solo[ch];
    else st.solo[ch] = true;
  } else {
    var only = st.solo[ch] && soloRows().length === 1 && !single;
    st.solo = {};
    if (!only) st.solo[ch] = true;
  }
  if (st.play && st.play.temp) stopPreview(); // the temporary file holds one track
  else if (st.play) {
    st.play.all = true;
    st.play.ch = 0;
    mixChanged();
  }
  refresh();
}

// The playhead to this time. What plays goes there too, and stays what it is.
function moveHead(at) {
  if (st.phase !== 'idle') return;
  at = Math.max(0, Math.min(at, st.info.duration));
  if (st.play) startPlay(st.play.all ? 0 : st.play.ch, playSpan(st.range, Math.min(at, st.info.duration - MIN_RANGE), st.info.duration));
  else st.head = at;
  refresh();
}

// What was done in the window: wl_do <what> <values>
function wl_do(what) {
  var a = arrayfromargs(arguments).slice(1);
  if (what === 'closed') return windowClosed();
  if (!st.window || !st.info) return;
  var idle = st.phase === 'idle';
  if (what === 'ready') {
    told = '';
    refresh();
  } else if (what === 'touch') readMessage();
  else if (what === 'tick') toggleChannel(a[0]);
  else if (what === 'ring') togglePair(a[0]);
  else if (what === 'all') selectAll(!!a[0]);
  else if (what === 'silent') toggleSilent();
  else if (what === 'solo') toggleSolo(a[0], !!a[1]);
  else if (what === 'play') playRange();
  else if (what === 'from') playFrom(a[0], a[1]);
  else if (what === 'head') moveHead(a[0]);
  else if (what === 'range' && idle) {
    st.far = true;
    newRange(a[0], a[1]);
    refresh();
  } else if (what === 'ranged') {
    st.far = false;
    rangeChanged();
    refresh();
  } else if (what === 'clear') clearRange();
  else if (what === 'place') setPosition(!!a[0]);
  else if (what === 'import') startExtract();
  else if (what === 'name' && idle) setName(a[0], decodeURIComponent(String(a[1] || '')).replace(/^\s+|\s+$/g, ''));
  else if (what === 'time' && idle) setTime(a[0], String(a[1]));
  else if (what === 'lanes' || what === 'strip') outlet.apply(this, [0, what].concat(a));
}

// ---------- actions ----------

function browse() {
  if (st.phase !== 'idle') return;
  outlet(1, 'bang');
}

// Ticks or unticks a row by hand; the silence check leaves it alone from then on.
function setRow(ch, on) {
  st.sel[ch - 1] = on;
  st.touched[ch] = true;
  if (st.pairs[ch]) {
    st.sel[st.pairs[ch] - 1] = on;
    st.touched[st.pairs[ch]] = true;
  }
}

function toggleChannel(ch) {
  if (st.phase !== 'idle') return;
  setRow(ch, !st.sel[ch - 1]);
  rowsChanged();
}

function togglePair(ch) {
  if (st.phase !== 'idle' || !st.info || !canPair(ch, channelList())) return;
  commitEdit();
  if (st.play && (st.play.ch === ch || st.play.ch === ch + 1)) stopPreview();
  if (st.pairs[ch]) {
    setRow(ch, st.sel[ch - 1]);
    delete st.pairs[ch];
  } else {
    st.pairs[ch] = ch + 1;
    setRow(ch, st.sel[ch - 1]);
    if (st.solo[ch + 1]) st.solo[ch] = true; // the solo is the pair's now
    delete st.solo[ch + 1];
  }
  rowsChanged();
}

// Changes the channels in the list. Hidden ones are left alone.
function selectAll(on) {
  if (st.phase !== 'idle' || !st.info) return;
  var rows = displayRows();
  for (var i = 0; i < rows.length; i++) setRow(rows[i], on);
  rowsChanged();
}

function toggleSilent() {
  if (!st.info) return;
  st.showSilent = !st.showSilent;
  rowsChanged();
}

function setPosition(atCursor) {
  if (st.phase !== 'idle') return;
  st.atCursor = atCursor;
  refresh();
}

// The import button: what it says, and whether it does anything.
function importText() {
  var count = selectedCount();
  if (st.phase === 'extracting') return 'Cancel';
  if (st.phase === 'importing') return 'Importing';
  return count ? 'Import ' + count + (count === 1 ? ' track' : ' tracks') : 'Import';
}

function canImport() {
  return !!st.info && (st.phase === 'extracting' || (st.phase === 'idle' && selectedCount() > 0));
}

function startExtract() {
  if (st.phase === 'extracting') {
    outlet(0, 'cancel');
    return;
  }
  if (st.phase !== 'idle' || !st.info) return;
  commitEdit();
  stopPreview();
  if (!selectedCount()) {
    setStatus('Tick at least one channel.', 'bad');
    return;
  }
  var plan = importPlan(channelList());
  plan.path = st.info.path;
  if (st.range) plan.range = { start: st.range.start, end: st.range.end };
  plan.names = {};
  for (var i = 0; i < plan.channels.length; i++) {
    var ch = plan.channels[i];
    if ((st.names[ch] || st.pairs[ch]) && !leftOf(ch, st.pairs)) plan.names[ch] = displayName(ch);
  }
  st.phase = 'extracting';
  st.progress = 0;
  setStatus('Splitting audio', 'dim');
  pendingOutputs = [];
  outlet(0, 'extract', encodeURIComponent(JSON.stringify(plan)));
}

// ---------- Live import: one small step per tick ----------

function cancelSteps() {
  if (stepTask) {
    stepTask.cancel();
    stepTask = null;
  }
  job = null;
}

// Runs a step of the import. Should Live break it off, the import ends with a message.
function guarded(fn) {
  try {
    fn();
  } catch (e) {
    importFailed('Import stopped: ' + (e.message || e));
  }
}

function later(fn, ms) {
  stepTask = new Task(function () { guarded(fn); }, this);
  stepTask.schedule(ms);
}

function startImport(result) {
  st.phase = 'importing';
  var song = new LiveAPI('live_set');
  var pos = st.atCursor ? Number(first(song.get('current_song_time'))) : 0;
  job = {
    result: result,
    outputs: result.outputs,
    i: 0,
    position: pos,
    tempo: Number(first(song.get('tempo'))),
    made: [],
    problems: []
  };
  setStatus('Creating tracks', 'dim');
  later(stepCreateTrack, 10);
}

function stepCreateTrack() {
  if (!job) return;
  if (job.i >= job.outputs.length) {
    later(stepUnwarp, 150);
    return;
  }
  try {
    var song = new LiveAPI('live_set');
    song.call('create_audio_track', -1);
  } catch (e) {
    return importFailed('Live refused to create a track: ' + e);
  }
  later(stepPlaceClip, 30);
}

function stepPlaceClip() {
  if (!job) return;
  var out = job.outputs[job.i];
  var song = new LiveAPI('live_set');
  var count = song.getcount('tracks');
  var track = new LiveAPI('live_set tracks ' + (count - 1));
  if (Number(first(track.get('has_audio_input'))) !== 1 || track.getcount('arrangement_clips') !== 0) {
    return importFailed('Could not find the new audio track.');
  }
  track.set('name', out.name);
  var entry = { out: out, trackId: track.id, clipId: 0, triedAlt: false };
  job.made.push(entry);
  track.call('create_audio_clip', out.path, job.position);
  st.progress = job.i / job.outputs.length;
  setStatus('Importing ' + out.name, 'dim');
  later(stepFindClip, 40);
}

function stepFindClip() {
  if (!job) return;
  var entry = job.made[job.made.length - 1];
  var track = new LiveAPI('id ' + entry.trackId);
  var clips = track.get('arrangement_clips'); // ["id", n, "id", m, ...]
  if (!clips || clips.length < 2) {
    if (!entry.triedAlt && entry.out.maxPath) {
      entry.triedAlt = true;
      track.call('create_audio_clip', entry.out.maxPath, job.position);
      later(stepFindClip, 60);
      return;
    }
    job.problems.push(entry.out.name + ': Live did not create the clip');
  } else {
    entry.clipId = clips[1];
    var clip = new LiveAPI('id ' + entry.clipId);
    clip.set('warping', 0);
  }
  job.i++;
  later(stepCreateTrack, 20);
}

function stepUnwarp() {
  if (!job) return;
  // Live defers the warping setter; set it again for any clip still warped.
  var again = false;
  for (var i = 0; i < job.made.length; i++) {
    var e = job.made[i];
    if (!e.clipId) continue;
    var clip = new LiveAPI('id ' + e.clipId);
    if (Number(first(clip.get('warping'))) !== 0) {
      clip.set('warping', 0);
      again = true;
    }
  }
  job.unwarpTries = (job.unwarpTries || 0) + 1;
  if (again && job.unwarpTries < 5) later(stepUnwarp, 200);
  else later(stepVerify, 200);
}

function stepVerify() {
  if (!job) return;
  var expectedBeats = job.result.duration * job.tempo / 60;
  var good = 0;
  for (var i = 0; i < job.made.length; i++) {
    var e = job.made[i];
    if (!e.clipId) continue;
    var clip = new LiveAPI('id ' + e.clipId);
    var warped = Number(first(clip.get('warping')));
    var start = Number(first(clip.get('start_time')));
    var end = Number(first(clip.get('end_time')));
    var issue = '';
    if (warped !== 0) issue = 'Warp is still on';
    else if (Math.abs(start - job.position) > 0.001) issue = 'starts at beat ' + start.toFixed(3);
    else if (Math.abs((end - start) - expectedBeats) > 0.02) issue = 'length is ' + (end - start).toFixed(2) + ' beats, expected ' + expectedBeats.toFixed(2);
    if (issue) job.problems.push(e.out.name + ': ' + issue);
    else good++;
    post('WaveLeaf: ' + e.out.name + ' warp=' + warped + ' start=' + start + ' end=' + end + ' expectedBeats=' + expectedBeats + '\n');
  }
  var problems = job.problems;
  var total = job.outputs.length;
  job = null;
  stepTask = null;
  st.phase = 'idle';
  outlet(0, 'finished');
  if (problems.length) setStatus(good + ' of ' + total + ' imported. ' + problems[0] + (problems.length > 1 ? ' (+' + (problems.length - 1) + ' more)' : ''), 'bad');
  else setStatus('Imported ' + total + (total === 1 ? ' track' : ' tracks') + ', aligned, Warp off.', 'ok');
}

function importFailed(message) {
  cancelSteps();
  st.phase = 'idle';
  outlet(0, 'finished');
  setStatus(message, 'bad');
}

// ---------- drawing ----------

// The leaf's own greens, from its stem to its tip, as in the app icon; darker on a light theme.
var LEAF = [[0.373, 0.682, 0.431, 1], [0.765, 0.91, 0.553, 1]];
var LEAF_ON_LIGHT = [[0.16, 0.42, 0.24, 1], [0.33, 0.62, 0.3, 1]];

// The leaf moves when the device is ready and with every new recording, like the opening of the
// introduction video: a grey waveform, green running through it, and its bars becoming the leaf.
var LEAF_FROM = -0.25;   // the bars of the waveform rise
var LEAF_LENGTH = 1.6;
var LEAF_WAVE = [0.34, 0.66, 0.42, 0.9, 0.52, 0.74, 0.3]; // the waveform's bars, as parts of the leaf's half width
var leafTask = null;

function playLeaf(from) {
  if (leafTask) return; // already moving
  var began = clock();
  st.leaf = from;
  leafTask = new Task(function () {
    st.leaf = Math.min(LEAF_LENGTH, from + (clock() - began) / 1000);
    if (st.leaf >= LEAF_LENGTH) {
      leafTask.cancel();
      leafTask = null;
    }
    refresh();
  }, this);
  leafTask.interval = 33;
  leafTask.repeat();
}

// How far t is between a and b, from 0 to 1, starting and ending gently.
function eased(t, a, b) {
  var v = Math.max(0, Math.min(1, (t - a) / (b - a)));
  return v * v * (3 - 2 * v);
}

// The WaveLeaf mark, as in the app icon: waveform bars whose lengths trace a leaf,
// split by a midrib, with a short stem. Centred on (cx, cy) within a size x size box.
// t: seconds into its movement.
function leafMark(cx, cy, size, bg, t) {
  var g = mgraphics;
  var greens = C.light ? LEAF_ON_LIGHT : LEAF;
  var bars = LEAF_WAVE.length;
  var k = size / 640;
  var axis = 540 * k;
  var half = 196 * k;
  var bw = Math.max(1.2, (axis / bars) * 0.62);
  var turn = eased(t, 0.75, 1.4);
  var dx = Math.cos(Math.PI / 4 * turn); // the leaf points up and to the right
  var dy = Math.sin(Math.PI / 4 * turn);
  cx += 14 * k * dy;
  cy -= 14 * k * dy;
  function seg(along1, across1, along2, across2) {
    g.move_to(cx + dx * along1 + dy * across1, cy - dy * along1 + dx * across1);
    g.line_to(cx + dx * along2 + dy * across2, cy - dy * along2 + dx * across2);
    g.stroke();
  }
  try { g.set_line_cap('round'); } catch (e) {}
  g.set_line_width(bw);
  var up = eased(t, LEAF_FROM, 0);
  for (var i = 0; i < bars; i++) {
    var u = (i + 0.5) / bars;
    var grown = eased(t, 0.7 + i * 0.03, 1.2 + i * 0.03);
    var part = Math.pow(Math.sin(Math.PI * Math.pow(u, 0.72)), 0.9);
    var h = Math.max(0.01, half * (LEAF_WAVE[i] * up * (1 - grown) + part * grown) - bw / 2);
    var x = -axis / 2 + u * axis;
    var lit = eased(t, 0.05 + i * 0.08, 0.2 + i * 0.08);
    color(mix(C.dim, mix(greens[0], greens[1], u), lit));
    seg(x, -h, x, h);
  }
  var gap = eased(t, 1.2, 1.5);
  if (gap > 0) {
    color(bg);
    g.set_line_width(Math.max(1, 15 * k) * gap);
    seg(-axis / 2 - 4 * k, 0, axis / 2 - 110 * k, 0);
    color(greens[0]);
    g.set_line_width(Math.max(1.2, 22 * k) * gap);
    seg(-axis / 2 - (40 + 52 * gap) * k, 0, -axis / 2 - 40 * k, 0);
  }
  try { g.set_line_cap('butt'); } catch (e) {}
}

// lit: stretches, as [from, to] fractions of the recording, that keep their colour; the rest
// is grey. Without it, everything does. played: the stretch already heard, in white.
function waveform(ch, x, y, w, h, on, lit, played) {
  var g = mgraphics;
  var wv = st.waves[ch];
  var mid = y + h / 2;
  if (!wv) {
    color(C.faint, 0.5);
    g.rectangle(x, mid - 0.5, w, 1);
    g.fill();
    return;
  }
  // blocks of one width, as many as fit, each as high as the highest level under it
  var n = Math.max(1, Math.round(w / BLOCK));
  var bw = w / n;
  var each = wv.levels.length / n;
  // one pass per colour: 0 = lit, 1 = grey, 2 = already played
  for (var pass = 0; pass < 3; pass++) {
    color(pass === 2 ? C.played : (pass === 1 || !on ? C.waveOff : C.wave));
    var any = false;
    for (var b = 0; b < n; b++) {
      var f = (b + 0.5) / n;
      var kind = played && within(f, played) ? 2 : 1;
      if (kind === 1 && !lit) kind = 0;
      for (var k = 0; kind === 1 && k < lit.length; k++) if (within(f, lit[k])) kind = 0;
      if (kind !== pass) continue;
      var level = 0;
      for (var i = Math.floor(b * each); i < Math.max(Math.floor(b * each) + 1, Math.min(wv.levels.length, Math.ceil((b + 1) * each - 0.001))); i++) level = Math.max(level, wv.levels[i]);
      var a = Math.max(0.5, (level / 255) * (h / 2));
      g.rectangle(x + b * bw, mid - a, Math.max(1, bw - 0.6), a * 2);
      any = true;
    }
    if (any) g.fill();
  }
}

function within(f, stretch) {
  return f >= stretch[0] && f < stretch[1];
}

// The level shown for a row: the louder side of a pair. 'silent' once the whole recording
// has been read, 'quiet' while only samples of it have.
function peakText(ch) {
  var right = st.pairs[ch];
  var wv = st.waves[ch];
  if (!wv || (right && !st.waves[right])) return '';
  var peak = right ? Math.max(wv.peak, st.waves[right].peak) : wv.peak;
  if (peak < SILENT) return rowSilent(ch, channelList()) ? 'silent' : 'quiet';
  return (20 * Math.log(peak) / Math.LN10).toFixed(1) + ' dB';
}

// Plays or stops: orange with a square while playing.
function playButton(x, y, enabled) {
  var g = mgraphics;
  var on = !!st.play;
  button('play', '', x, y, 18, 16, playRange, on ? 'on' : 'plain', enabled);
  color(!enabled ? C.ctlOff : (on ? C.ctlOnFg : C.ctlFg));
  if (on) {
    g.rectangle(x + 6, y + 5, 6, 6);
  } else {
    g.move_to(x + 6.5, y + 4.5);
    g.line_to(x + 12.5, y + 8);
    g.line_to(x + 6.5, y + 11.5);
  }
  g.fill();
}

function drawFileColumn(H, idle) {
  var g = mgraphics;
  // drop target: a display panel (the dropfile object sits invisibly on top of it)
  var x = PAD - 2, y = PAD - 2, w = LEFT - PAD * 2 + 2, h = H - PAD * 2 - 18;
  color(C.panel);
  g.rectangle_rounded(x, y, w, h, 3, 3);
  g.fill();
  leafMark(x + w / 2, y + 40, 40, C.panel, st.leaf);
  var a = st.info ? 'Drop another' : 'Drop a';
  var b = st.info ? 'WAV here' : 'multichannel WAV';
  label(a, x + (w - g.text_measure(a)[0]) / 2, y + 74, C.dim);
  label(b, x + (w - g.text_measure(b)[0]) / 2, y + 86, C.dim);
  button('browse', 'Browse', x, H - PAD - 14, w, 16, browse, 'plain', idle);
}

// The scrollbar's thumb: { y, h }, or null when every row fits.
function thumb(rowCount) {
  if (rowCount <= VISIBLE_ROWS) return null;
  var track = VISIBLE_ROWS * ROW_H;
  var h = Math.max(16, track * VISIBLE_ROWS / rowCount);
  return { y: GRID_Y + (track - h) * st.top / (rowCount - VISIBLE_ROWS), h: h };
}

function drawScrollbar(rowCount) {
  var t = thumb(rowCount);
  if (!t) return;
  var hot = hit('scroll', BAR_X - 3, GRID_Y, BAR_W + 6, VISIBLE_ROWS * ROW_H, startScroll) || (st.drag && st.drag.kind === 'scroll');
  color(C.faint, 0.35);
  mgraphics.rectangle_rounded(BAR_X, GRID_Y, BAR_W, VISIBLE_ROWS * ROW_H, BAR_W, BAR_W);
  mgraphics.fill();
  color(hot ? C.text : C.dim);
  mgraphics.rectangle_rounded(BAR_X, t.y, BAR_W, t.h, BAR_W, BAR_W);
  mgraphics.fill();
}

// Pressing beside the thumb brings its middle to the pointer.
function startScroll(x, y) {
  var t = thumb(displayRows().length);
  st.drag = { kind: 'scroll', dy: y >= t.y && y < t.y + t.h ? y - t.y : t.h / 2 };
  dragScroll(y);
}

function dragScroll(y) {
  var count = displayRows().length;
  var t = thumb(count);
  if (!t) return;
  scrollTo(Math.round((y - st.drag.dy - GRID_Y) / (VISIBLE_ROWS * ROW_H - t.h) * (count - VISIBLE_ROWS)));
}

// What the file line says about silent channels, or ''.
function silentText() {
  if (st.checking) return 'Checking ' + st.checking + (st.checking === 1 ? ' quiet channel' : ' quiet channels');
  var n = buildRows(channelList()).hideable;
  if (!n) return '';
  return st.showSilent ? 'Hide ' + n + ' silent' : n + ' silent hidden';
}

function detailsText(info) {
  var parts = [info.channelCount + ' ch', info.bits + '-bit' + (info.isFloat ? ' float' : ''), (info.sampleRate / 1000) + ' kHz', formatDuration(info.duration)];
  if (info.recorder) parts.push(info.recorder);
  if (info.scene || info.take) parts.push('Sc ' + (info.scene || '-') + ' Tk ' + (info.take || '-'));
  return parts.join('   ');
}

// Opens and closes the window: Live's own arrow for a device that has a larger view, as on
// Spectrum. Live keeps the title bar to itself, so it stands just below, under the switch.
// Orange while the window is open, like Live's wrench.
var ARROW = 13;      // its diameter
var arrowInk = [];   // what it was last drawn with

function windowArrow(cx, cy) {
  var g = onto, d = ARROW;
  hit('window', cx - 9, cy - 8.5, 19, 17, st.window ? closeWindow : openWindow);
  arrowInk = st.window ? [C.ctlOn, C.ctlOnFg] : [mix(C.panel, C.text, st.hover === 'window' ? 0.42 : 0.29), C.text];
  color(arrowInk[0]);
  g.ellipse(cx - d / 2, cy - d / 2, d, d);
  g.fill();
  color(arrowInk[1]);
  g.set_line_width(1.2);
  // the stem, the two sides of the head, and the line it rises from, as parts of the diameter
  var lines = [[0, 0.13, 0, -0.29], [-0.22, -0.08, 0, -0.3], [0.22, -0.08, 0, -0.3], [-0.21, 0.245, 0.21, 0.245]];
  for (var i = 0; i < lines.length; i++) {
    g.move_to(cx + lines[i][0] * d, cy + lines[i][1] * d);
    g.line_to(cx + lines[i][2] * d, cy + lines[i][3] * d);
    g.stroke();
  }
}

// File name, what is known about silent channels, and the recording's details.
function drawFileLine(info, x, right) {
  var g = mgraphics;
  var head = detailsText(info);
  windowArrow(x + 5.5, 15.5);
  x += 18;
  labelRight(head, right, 19, C.dim);
  var note = silentText();
  var noteW = note ? g.text_measure(note)[0] : 0;
  var name = fit(info.fileName, right - x - g.text_measure(head)[0] - 12 - (note ? noteW + 12 : 0));
  label(name, x, 19, C.text);
  if (!note) return;
  var nx = x + g.text_measure(name)[0] + 12;
  var hot = !st.checking && hit('silent', nx - 4, 8, noteW + 8, 16, toggleSilent);
  label(note, nx, 19, hot ? C.text : C.dim);
  if (st.checking) return;
  color(hot ? C.dim : C.faint);
  g.rectangle(nx, 21, noteW, 1);
  g.fill();
}

function drawRows(info, idle) {
  var g = mgraphics;
  var rows = displayRows();
  var list = channelList();
  var cut = null; // a name under the pointer that doesn't fit
  st.top = clampScroll(st.top, rows.length);
  var shown = Math.min(VISIBLE_ROWS, rows.length);
  var length = info.duration;
  var range = st.range && [st.range.start / length, st.range.end / length];
  if (range) {
    color(C.text, 0.06);
    g.rectangle(WAVE_X + range[0] * WAVE_W, GRID_Y, (range[1] - range[0]) * WAVE_W, shown * ROW_H);
    g.fill();
  }
  for (var i = 0; i < shown; i++) {
    (function (chan, c) {
      var paired = !!st.pairs[chan];
      var on = st.sel[chan - 1];
      var id = 'row' + chan + ':';
      var base = c.y + 10;

      // mono / stereo toggle
      var ring = canPair(chan, list);
      if (idle && ring) hit(id + 'mode', c.iconX - 2, c.y, 19, ROW_H, function () { togglePair(chan); });
      modeIcon(c.iconX, c.y, paired, paired ? C.accent : (ring ? C.dim : C.faint));

      if (idle) hit(id + 'box', c.boxX - 3, c.y, c.nameX - c.boxX - 2, ROW_H, function () { toggleChannel(chan); });
      checkbox(c.boxX, c.y + 1.5, on);
      labelRight(paired ? chan + '\u00b7' + st.pairs[chan] : String(chan), c.numRight, base, on ? C.dim : C.faint);

      if (idle) hit(id + 'name', c.nameX - 4, c.y, c.nameW + 8, ROW_H, function () { beginEdit(chan); });
      if (st.editing !== chan) label(displayName(chan), c.nameX, base, on ? C.text : C.dim, c.nameW);
      else drawField(c.nameX - 4, c.y - 0.5, c.waveX - c.nameX, ROW_H + 1, C.panel);
      if (idle && !st.editing && st.hover === id + 'name' && g.text_measure(displayName(chan))[0] > c.nameW) cut = { text: displayName(chan), y: c.y, base: base, on: on };

      var playing = heardRow(chan);
      var lit = range ? [range] : null;
      var played = null;
      if (playing) {
        played = [st.play.start / length, st.play.at / length];
        lit = (lit || []).concat([[played[0], st.play.end / length]]);
      }
      if (paired) {
        waveform(chan, c.waveX, c.y + 1, c.waveW, 5, on || playing, lit, played);
        waveform(st.pairs[chan], c.waveX, c.y + 7, c.waveW, 5, on || playing, lit, played);
      } else {
        waveform(chan, c.waveX, c.y + 1.5, c.waveW, ROW_H - 3, on || playing, lit, played);
      }
      labelRight(peakText(chan), c.dbRight, base, on ? C.dim : C.faint);
      // click to listen from that point, or drag to choose a range
      var waveHot = idle && hit(id + 'wave', c.waveX, c.y, c.waveW, ROW_H, function (mx) { startWave(chan, mx); });
      if (playing) {
        color(C.played);
        g.rectangle(Math.min(c.waveX + c.waveW - 1.5, c.waveX + c.waveW * played[1]), c.y, 1.5, ROW_H);
        g.fill();
      } else if (waveHot && !st.edge && !st.drag) {
        color(C.text, 0.45);
        g.rectangle(Math.max(c.waveX, Math.min(c.waveX + c.waveW - 1, st.hoverX)), c.y, 1, ROW_H);
        g.fill();
      }
    })(rows[st.top + i], cell(i));
  }
  if (range) {
    drawEdge('start', range[0], shown);
    drawEdge('end', range[1], shown);
  }
  drawScrollbar(rows.length);
  if (cut) {
    // all of it, over the waveform
    var whole = fit(cut.text, LEVEL_RIGHT - NAME_X);
    color(C.panel);
    var end = WAVE_X + Math.ceil((NAME_X + g.text_measure(whole)[0] + 6 - WAVE_X) / BLOCK) * BLOCK; // between two blocks
    g.rectangle(NAME_X - 4, cut.y - 1, end - NAME_X + 4, ROW_H + 2);
    g.fill();
    label(whole, NAME_X, cut.base, cut.on ? C.text : C.dim);
  }
}

// One edge of the range; wider while it can be, or is being, dragged.
function drawEdge(which, at, rowsShown) {
  var w = st.edge === which || (st.drag && st.drag.edge === which) ? 2 : 1;
  color(C.accent);
  mgraphics.rectangle(Math.min(WAVE_X + WAVE_W - w, Math.max(WAVE_X, WAVE_X + at * WAVE_W - w / 2)), GRID_Y, w, rowsShown * ROW_H);
  mgraphics.fill();
}

// Start, end and length of the range, and Clear. Leaves out the length if room is short.
function drawRange(x, y, room) {
  var g = mgraphics;
  var from = timeText(st.range.start);
  var to = timeText(st.range.end);
  var span = st.range.end - st.range.start;
  var length = span < 60 ? span.toFixed(1) + ' s' : timeText(span);
  function width(t) { return g.text_measure(t)[0]; }
  var dash = width(' \u2013 ');
  var needs = width(from) + dash + width(to) + 10 + width('Clear');
  var dim = mix(C.surface, C.ctlFg, 0.6);
  function time(which, text) {
    timeBoxes[which] = { x: x, y: y, w: width(text) };
    var hot = hit(which === 'start' ? 'timeStart' : 'timeEnd', x - 2, y, width(text) + 4, 16, function () { beginTimeEdit(which); });
    if (st.editing !== which) label(text, x, y + 11.5, C.ctlFg);
    else drawField(x - 3, y + 1, width(text) + 5, 14, C.surface);
    if (hot && st.editing !== which) {
      color(dim);
      g.rectangle(x, y + 13.5, width(text), 1);
      g.fill();
    }
    x += width(text);
  }
  time('start', from);
  label(' \u2013 ', x, y + 11.5, dim);
  x += dash;
  time('end', to);
  x += 10;
  if (needs + width(length) + 10 <= room) {
    label(length, x, y + 11.5, dim);
    x += width(length) + 10;
  }
  var hot = hit('clear', x - 3, y, width('Clear') + 6, 16, clearRange);
  label('Clear', x, y + 11.5, hot ? C.ctlFg : dim);
}

function paint() {
  var W = size()[0];
  var H = size()[1];
  var g = mgraphics;
  hits = [];
  remember();
  loadTheme();
  color(C.surface);
  g.rectangle(0, 0, W, H);
  g.fill();
  g.select_font_face(FONT);
  g.set_font_size(FONT_SIZE);

  var idle = st.phase === 'idle';
  var info = st.info;
  drawFileColumn(H, idle);

  var px = LEFT;
  var pw = W - LEFT - PAD + 2;
  var top = PAD - 2;
  var by = H - PAD - 14;   // top of the button row

  // display panel: file details, then the channel list
  color(C.panel);
  g.rectangle_rounded(px, top, pw, by - 6 - top, 3, 3);
  g.fill();
  if (info) {
    drawFileLine(info, px + 8, px + pw - 8);
    drawRows(info, idle);
  } else {
    label('WaveLeaf', px + 8, 19, C.text);
    label('Multichannel WAV importer', px + 16 + g.text_measure('WaveLeaf')[0], 19, C.dim);
    var msg = st.ready && !st.asked && st.statusKind !== 'bad' ? 'Drop a recording on the left, or click Browse.' : st.status;
    var sub = !st.ready || st.asked ? '' : 'Each channel becomes its own track, aligned and unwarped.';
    if (st.ready && st.statusKind === 'bad') sub = st.saved ? 'Connect its disk and open the Set again, or drop it here. Your names and choices are kept.' : 'Drop a recording on the left, or click Browse.';
    var my = GRID_Y + (VISIBLE_ROWS * ROW_H) / 2;
    label(msg, px + (pw - g.text_measure(msg)[0]) / 2, my - 2, st.ready ? C.text : C.dim);
    label(sub, px + (pw - g.text_measure(sub)[0]) / 2, my + 12, C.dim);
  }

  // button row, on the device surface
  var x = px;
  button('all', 'All', x, by, 30, 16, function () { selectAll(true); }, 'plain', idle && !!info);
  x += 32;
  button('none', 'None', x, by, 38, 16, function () { selectAll(false); }, 'plain', idle && !!info);
  x += 48;
  label('Place at', x, by + 11.5, C.ctlFg);
  x += g.text_measure('Place at')[0] + 6;
  button('posStart', 'Start', x, by, 40, 16, function () { setPosition(false); }, st.atCursor ? 'plain' : 'on', idle);
  x += 39;
  button('posCursor', 'Playhead', x, by, 56, 16, function () { setPosition(true); }, st.atCursor ? 'on' : 'plain', idle);
  x += 56 + 9;
  playButton(x, by, idle && !!info && (!!st.play || mixRows().length > 0));
  x += 26;

  var importW = 100;
  button('import', importText(), px + pw - importW, by, importW, 16, startExtract, 'plain', canImport());

  var sw = px + pw - importW - 10 - x;
  if (st.phase !== 'idle') {
    var tw = Math.min(sw * 0.45, g.text_measure(st.status)[0] + 8);
    label(st.status, x, by + 11.5, C.ctlFg, tw);
    var bx = x + tw + 4;
    color(C.ctlBg);
    g.rectangle_rounded(bx, by + 6, sw - tw - 4, 4, 2, 2);
    g.fill();
    color(C.ctlOn);
    g.rectangle_rounded(bx, by + 6, Math.max(4, (sw - tw - 4) * Math.max(0, Math.min(1, st.progress))), 4, 2, 2);
    g.fill();
  } else if (st.range && st.statusKind === 'dim') {
    drawRange(x, by, sw);
  } else if (info) {
    label(st.status, x, by + 11.5, st.statusKind === 'bad' ? C.bad : C.ctlFg, sw);
  }
}

// Text for Live's Info View, shown while the mouse is over part of the device.
function infoFor(id) {
  if (!id) return 'Imports a multichannel WAV as separate, aligned tracks. Drop a file on the left to begin.';
  if (id === 'window') return st.window ? 'Close the window.' : 'Open the recording in a larger window, with zoom.';
  if (id === 'browse') return 'Choose a multichannel WAV file to import.';
  if (id === 'all') return 'Tick every channel in the list.';
  if (id === 'none') return 'Untick every channel in the list.';
  if (id === 'silent') return st.showSilent ? 'Hide the channels that are silent throughout the recording.' : 'Show the channels that are silent throughout the recording.';
  if (id === 'scroll') return 'Drag to see more channels, or use the mouse wheel.';
  if (id === 'play') return st.play ? 'Stop listening.' : (st.range ? 'Listen to the range, with every ticked channel together.' : 'Listen to the recording, with every ticked channel together.') + ' Many loud channels are turned down so that they don\u2019t distort. This does not change what is imported.';
  if (id === 'timeStart') return 'Start of the range. Click to type a time, such as 47, 1:02.5 or 1:02:18.';
  if (id === 'timeEnd') return 'End of the range. Click to type a time, such as 47, 1:02.5 or 1:02:18.';
  if (id === 'clear') return 'Remove the range and import the whole recording.';
  if (id === 'posStart') return 'Place the imported clips at the start of the Arrangement.';
  if (id === 'posCursor') return 'Place the imported clips at the Arrangement playhead.';
  if (id === 'import') return 'Split the ticked channels into audio files and add each as a new track, aligned, with Warp off.';
  if (id.indexOf(':mode') > 0) return 'Join this channel with the next one as a single stereo track, or split a stereo pair back into two.';
  if (id.indexOf(':box') > 0) return 'Tick to import this channel. Silent channels start unticked.';
  if (id.indexOf(':name') > 0) return displayName(parseInt(id.slice(3), 10)) + '. Click to rename. The name is used for the track and the audio file.';
  if (id.indexOf(':wave') > 0) return 'Click to hear this channel from that point. The play button stops it. Drag to choose a range to import; drag its edges to change it.';
  return '';
}

function showInfo(id) {
  try {
    box.setboxattr('annotation_name', 'WaveLeaf');
    box.setboxattr('annotation', infoFor(id));
  } catch (e) {}
}

function hitAt(x, y) {
  for (var i = hits.length - 1; i >= 0; i--) {
    var h = hits[i];
    if (x >= h.x && x < h.x + h.w && y >= h.y && y < h.y + h.h) return h;
  }
  return null;
}

// A click anywhere ends typing, and a message that has been read.
function readMessage() {
  if (st.editing) commitEdit();
  if (st.phase === 'idle' && st.info && st.statusKind !== 'dim') setStatus(HINT, 'dim');
}

function onclick(x, y) {
  if (st.window) outlet(4, 'wl_commit'); // what is being typed there
  readMessage();
  var h = hitAt(x, y);
  if (h) h.fn(x, y);
}

// Max calls this while the button is down, and once more with button 0 for the release.
function ondrag(x, y, down) {
  if (!st.drag) return;
  var wave = st.drag.kind === 'wave';
  if (down) {
    if (wave) dragWave(x);
    else dragScroll(y);
    return;
  }
  if (wave) dropWave();
  st.drag = null;
  refresh();
}

function onwheel(x, y, dx, dy) {
  if (!st.info || x < LEFT || st.drag) return;
  var last = displayRows().length;
  st.wheel -= dy * WHEEL_POINTS / ROW_H;
  var whole = st.wheel > 0 ? Math.floor(st.wheel) : Math.ceil(st.wheel);
  var want = st.top + whole;
  st.wheel -= whole;
  if (clampScroll(want, last) !== want) st.wheel = 0; // at an end: don't store travel
  scrollTo(want);
}

function onidle(x, y) {
  var h = hitAt(x, y);
  var id = h ? h.id : '';
  var overWave = id.indexOf(':wave') > 0;
  if (id !== st.hover) showInfo(id);
  pointAtEdge(overWave ? edgeAt(x, st.range, WAVE_X, WAVE_W, st.info.duration) : '');
  if (id !== st.hover || (overWave && x !== st.hoverX)) {
    var redraw = overWave || lightsUp(id) || lightsUp(st.hover);
    st.hover = id;
    st.hoverX = x;
    if (redraw) refresh();
  }
}

// Parts drawn differently while the pointer is over them.
function lightsUp(id) {
  return id.indexOf(':wave') > 0 || id.indexOf(':name') > 0 || id === 'silent' || id === 'window' || id === 'scroll' || id === 'timeStart' || id === 'timeEnd' || id === 'clear';
}

// Shows that a range edge can be dragged: a left-right pointer, and a wider line in case
// Max does not change the pointer.
function pointAtEdge(edge) {
  if (edge === st.edge) return;
  st.edge = edge;
  try { setcursor(edge ? 8 : 1); } catch (e) {}
  refresh();
}

function onidleout() {
  pointAtEdge('');
  if (st.hover) {
    st.hover = '';
    showInfo('');
    refresh();
  }
}

function onresize() {
  refresh();
}

// After this script is (re)loaded, ask the engine for the current file again.
var resendTask = new Task(function () { outlet(0, 'resend'); }, this);
resendTask.schedule(300);

// DEV-AUTOTEST (see waveleaf.node.js)
function wl_autotest(mode) {
  if (mode === 'manual') return;
  if (mode === 'select') {
    st.range = makeRange(Math.round(st.info.duration * 0.42), Math.round(st.info.duration * 0.865), st.info.duration);
    refresh();
    return;
  }
  if (mode === 'window') {
    openWindow();
    return;
  }
  if (mode === 'edit') {
    beginEdit(3);
    return;
  }
  if (mode === 'preview') {
    playFrom(3, st.info.duration * 0.4);
    return;
  }
  if (mode === 'range' || mode === 'rangepreview') st.range = makeRange(18, 47, st.info.duration);
  if (mode === 'rangepreview') {
    playRange();
    return;
  }
  if (mode === 'paired') {
    togglePair(1);
    return;
  }
  if (mode === 'renamed') {
    st.names[3] = 'Boom Mic';
    togglePair(1);
    st.names[1] = 'Mix';
  }
  if (mode === 'stereo') {
    togglePair(1);
    toggleChannel(5);
  }
  startExtract();
}
