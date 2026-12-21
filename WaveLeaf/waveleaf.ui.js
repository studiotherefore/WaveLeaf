// WaveLeaf: device interface and Live integration (jsui, ES5).
// Inlet: messages from node.script and from the name editor.
// Outlet 0: to node.script. Outlet 1: bang opens the file dialog. Outlet 2: to the audition player.
autowatch = 1;
inlets = 1;
outlets = 3;

mgraphics.init();
mgraphics.relative_coords = 0;
mgraphics.autofill = 0;

var FONT = 'Ableton Sans Medium';
var LEFT = 104;      // width of the file column (drop zone and Browse)
var PAD = 8;
var ROWS = 8;
var ROW_H = 13;
var GRID_Y = 31;
var MAX_CH = 32;
var SILENT = 0.0001; // -80 dBFS

var C = {
  bg: [0.13, 0.13, 0.13, 1],
  panel: [0.175, 0.175, 0.175, 1],
  rowHover: [0.22, 0.22, 0.22, 1],
  line: [0.3, 0.3, 0.3, 1],
  text: [0.86, 0.86, 0.86, 1],
  dim: [0.52, 0.52, 0.52, 1],
  faint: [0.36, 0.36, 0.36, 1],
  accent: [1.0, 0.68, 0.2, 1],
  accentDim: [0.62, 0.45, 0.2, 1],
  wave: [0.56, 0.74, 0.6, 1],
  played: [0.96, 0.98, 0.96, 1],
  waveOff: [0.32, 0.34, 0.32, 1],
  ok: [0.45, 0.8, 0.5, 1],
  bad: [1.0, 0.45, 0.4, 1],
  button: [0.26, 0.26, 0.26, 1],
  buttonHover: [0.33, 0.33, 0.33, 1],
  dark: [0.07, 0.07, 0.07, 1]
};

var st = {
  ready: false,
  info: null,
  sel: [],        // sel[i] true if channel i+1 is selected
  pairs: {},      // pairs[left] = right
  names: {},      // names[channel] = custom name typed by the user
  waves: {},      // waves[channel] = { peak: linear, levels: [0..255] }
  touched: false, // the user has changed the selection themselves
  editing: 0,     // channel whose name is being edited, or 0
  atCursor: false,
  phase: 'idle',  // idle | extracting | importing
  progress: 0,
  status: 'Starting engine...',
  statusKind: 'dim',
  hover: '',
  hoverX: 0,
  play: null      // { ch, startFraction, seconds, t0 } while a channel is being auditioned
};
var hits = [];
var job = null;
var stepTask = null;
var pendingOutputs = [];
var HINT = 'Click a waveform to listen.';
var playTask = null;

// ---------- messages from node.script ----------

function wl_ready() {
  st.ready = true;
  if (!st.info) setStatus('', 'dim');
}

function wl_info(text) {
  var info = JSON.parse(decodeURIComponent(String(text)));
  info.channels = [].concat(info.channels || []);
  info.pairs = [].concat(info.pairs || []);
  info.warnings = [].concat(info.warnings || []);
  st.info = info;
  st.sel = [];
  st.pairs = {};
  st.names = {};
  st.waves = {};
  st.touched = false;
  endEdit();
  stopPreview();
  var i;
  for (i = 0; i < info.channels.length; i++) st.sel.push(true);
  for (i = 0; i < info.pairs.length; i++) {
    if (info.pairs[i] && info.pairs[i].left) st.pairs[info.pairs[i].left] = info.pairs[i].right;
  }
  st.phase = 'idle';
  if (info.channelCount > MAX_CH) setStatus('This file has ' + info.channelCount + ' channels; only the first ' + MAX_CH + ' are shown.', 'bad');
  else if (info.warnings.length && info.warnings[0]) setStatus(String(info.warnings[0]), 'bad');
  else setStatus(HINT, 'dim');
}

// wl_wave <channel> <peak> <level 0..255> ...
function wl_wave() {
  var a = arrayfromargs(arguments);
  st.waves[a[0]] = { peak: a[1], levels: a.slice(2) };
  mgraphics.redraw();
}

function wl_waves_done() {
  if (!st.info || st.touched) return;
  // Untick channels that carry no signal, unless that would untick everything.
  var silent = [];
  var i;
  for (i = 0; i < st.info.channels.length; i++) {
    var w = st.waves[i + 1];
    if (w && w.peak < SILENT) silent.push(i);
  }
  if (!silent.length || silent.length === st.info.channels.length) return;
  for (i = 0; i < silent.length; i++) st.sel[silent[i]] = false;
  if (st.statusKind !== 'bad') setStatus(silent.length + (silent.length === 1 ? ' silent channel' : ' silent channels') + ' unticked.', 'dim');
  else mgraphics.redraw();
}

function wl_error() {
  cancelSteps();
  st.phase = 'idle';
  setStatus(arrayfromargs(arguments).join(' '), 'bad');
}

function wl_progress(p) {
  if (st.phase !== 'extracting') return;
  st.progress = p;
  mgraphics.redraw();
}

function wl_output(text) {
  pendingOutputs.push(JSON.parse(decodeURIComponent(String(text))));
}

function wl_done(text) {
  var result = JSON.parse(decodeURIComponent(String(text)));
  result.outputs = pendingOutputs;
  pendingOutputs = [];
  startImport(result);
}

// ---------- helpers ----------

function setStatus(text, kind) {
  st.status = text;
  st.statusKind = kind || 'dim';
  mgraphics.redraw();
}

function first(v) {
  return v instanceof Array ? v[0] : v;
}

function partnerOf(ch) {
  // the left channel of the pair this channel is the right half of, or 0
  for (var k in st.pairs) if (st.pairs[k] === ch) return parseInt(k, 10);
  return 0;
}

function selectedCount() {
  var n = 0;
  if (!st.info) return 0;
  for (var i = 0; i < st.info.channels.length; i++) {
    if (partnerOf(i + 1)) continue;
    if (st.sel[i]) n++;
  }
  return n;
}

function formatDuration(s) {
  var m = Math.floor(s / 60);
  var r = Math.floor(s - m * 60);
  return m + ':' + (r < 10 ? '0' : '') + r;
}

function displayName(ch) {
  if (st.names[ch]) return st.names[ch];
  var info = st.info;
  var nm = info.channels[ch - 1].name;
  if (st.pairs[ch]) {
    for (var p = 0; p < info.pairs.length; p++) {
      if (info.pairs[p] && info.pairs[p].left === ch && info.pairs[p].right === st.pairs[ch]) return info.pairs[p].name;
    }
    return nm + ' + ' + info.channels[st.pairs[ch] - 1].name;
  }
  return nm;
}

function size() {
  return [box.rect[2] - box.rect[0], box.rect[3] - box.rect[1]];
}

// Channels shown as rows: every channel except the right half of a stereo pair.
function displayRows() {
  var out = [];
  var n = Math.min(st.info.channels.length, MAX_CH);
  for (var ch = 1; ch <= n; ch++) if (!partnerOf(ch)) out.push(ch);
  return out;
}

function slotOf(ch) {
  var rows = displayRows();
  for (var i = 0; i < rows.length; i++) if (rows[i] === ch) return i;
  return 0;
}

// Geometry of the row in slot i. One, two or four columns depending on channel count.
function cell(i) {
  var W = size()[0];
  var n = Math.min(st.info.channels.length, MAX_CH);
  var cols = n <= ROWS ? 1 : (n <= ROWS * 2 ? 2 : 4);
  var cw = (W - LEFT - PAD) / cols;
  var x = LEFT + Math.floor(i / ROWS) * cw;
  var y = GRID_Y + (i % ROWS) * ROW_H;
  var nameW = cols === 1 ? 132 : (cols === 2 ? 84 : 46);
  var dbW = cols === 1 ? 46 : 0;
  var nameX = x + (cols === 4 ? 52 : 62);
  var waveX = nameX + nameW + 8;
  var right = x + cw - 6;
  return {
    cols: cols, x: x, y: y, w: cw, iconX: x + 4, boxX: x + 23, numRight: nameX - 8,
    nameX: nameX, nameW: nameW, waveX: waveX, waveW: right - dbW - (dbW ? 6 : 0) - waveX, dbRight: right, dbW: dbW
  };
}

// ---------- renaming (a textedit box moved over the clicked row) ----------

function nameBox() {
  return this.patcher.getnamed('wlname');
}

function beginEdit(ch) {
  if (st.phase !== 'idle' || !st.info) return;
  commitEdit();
  var tb = nameBox();
  if (!tb) return;
  var g = cell(slotOf(ch));
  var origin = box.getboxattr('presentation_rect');
  st.editing = ch;
  tb.setboxattr('presentation_rect', origin[0] + g.nameX - 3, origin[1] + g.y - 2, g.nameW + 6, 16);
  tb.message.apply(tb, ['set'].concat(displayName(ch).split(' ')));
  tb.setboxattr('hidden', 0);
  tb.message('select');
  setStatus('Type a name and press Return.', 'dim');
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

// from the textedit: "text <name>" on Return or bang
function text() {
  if (!st.editing) return;
  var ch = st.editing;
  var value = arrayfromargs(arguments).join(' ').replace(/^\s+|\s+$/g, '');
  if (value && value !== displayName(ch)) st.names[ch] = value;
  else if (!value) delete st.names[ch];
  endEdit();
  setStatus(HINT, 'dim');
}

// ---------- audition ----------

function previewAt(ch, fraction, seconds) {
  if (st.phase !== 'idle' || !st.info) return;
  commitEdit();
  if (st.play && st.play.ch === ch && !seconds) {
    stopPreview();
    return;
  }
  outlet(0, 'preview', ch, st.pairs[ch] || 0, Math.max(0, Math.min(0.999, fraction)), seconds || 0);
}

// wl_preview <channel> <startFraction> <seconds> <sampleRate> <path...>
function wl_preview() {
  var a = arrayfromargs(arguments);
  var file = a.slice(4).join(' ');
  outlet(2, 'open', file);
  outlet(2, 1);
  st.play = { ch: a[0], startFraction: a[1], seconds: a[2], t0: new Date().getTime(), measure: st.measureNext };
  st.measureNext = false;
  if (playTask) playTask.cancel();
  playTask = new Task(playTick, this);
  playTask.interval = 40;
  playTask.repeat();
  setStatus('Playing ' + displayName(a[0]) + '. Click it again to stop.', 'dim');
}

function playTick() {
  if (!st.play) {
    if (playTask) playTask.cancel();
    return;
  }
  var elapsed = (new Date().getTime() - st.play.t0) / 1000;
  if (!st.play.measure && elapsed >= st.play.seconds) stopPreview();
  else mgraphics.redraw();
}

function stopPreview() {
  if (playTask) {
    playTask.cancel();
    playTask = null;
  }
  if (!st.play) return;
  st.play = null;
  outlet(2, 0);
  if (st.statusKind === 'dim') setStatus(HINT, 'dim');
  else mgraphics.redraw();
}

// from the player: playback reached the end of the file, or was stopped
function wl_playdone() {
  if (!st.play) return;
  var ms = new Date().getTime() - st.play.t0;
  if (ms < 150) return; // the stop of a previous preview, not this one
  var measured = st.play.measure;
  var asked = st.play.seconds;
  st.play = null;
  if (playTask) {
    playTask.cancel();
    playTask = null;
  }
  if (measured) setStatus('Preview of ' + asked.toFixed(2) + ' s ended after ' + (ms / 1000).toFixed(2) + ' s', 'dim');
  else if (st.statusKind === 'dim') setStatus(HINT, 'dim');
  else mgraphics.redraw();
}

// ---------- actions ----------

function browse() {
  if (st.phase !== 'idle') return;
  outlet(1, 'bang');
}

function toggleChannel(ch) {
  if (st.phase !== 'idle') return;
  st.touched = true;
  st.sel[ch - 1] = !st.sel[ch - 1];
  mgraphics.redraw();
}

function togglePair(ch) {
  if (st.phase !== 'idle' || !st.info) return;
  commitEdit();
  stopPreview();
  st.touched = true;
  if (st.pairs[ch]) {
    delete st.pairs[ch];
  } else {
    var next = ch + 1;
    if (next > st.info.channels.length || partnerOf(ch) || st.pairs[next]) return;
    st.pairs[ch] = next;
    st.sel[next - 1] = st.sel[ch - 1];
  }
  delete st.names[ch];
  mgraphics.redraw();
}

function selectAll(on) {
  if (st.phase !== 'idle' || !st.info) return;
  st.touched = true;
  for (var i = 0; i < st.sel.length; i++) st.sel[i] = on;
  mgraphics.redraw();
}

function setPosition(atCursor) {
  if (st.phase !== 'idle') return;
  st.atCursor = atCursor;
  mgraphics.redraw();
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
  var plan = { path: st.info.path, channels: [], pairs: [], names: {} };
  for (var i = 0; i < st.info.channels.length; i++) {
    var ch = i + 1;
    if (partnerOf(ch)) continue;
    if (!st.sel[i]) continue;
    plan.channels.push(ch);
    if (st.names[ch]) plan.names[ch] = st.names[ch];
    if (st.pairs[ch]) {
      plan.channels.push(st.pairs[ch]);
      plan.pairs.push({ left: ch, right: st.pairs[ch] });
    }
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

function later(fn, ms) {
  stepTask = new Task(fn, this);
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
  if (problems.length) setStatus(good + ' of ' + total + ' imported. ' + problems[0] + (problems.length > 1 ? ' (+' + (problems.length - 1) + ' more)' : ''), 'bad');
  else setStatus('Imported ' + total + (total === 1 ? ' track' : ' tracks') + ', aligned, Warp off.', 'ok');
}

function importFailed(message) {
  cancelSteps();
  st.phase = 'idle';
  setStatus(message, 'bad');
}

// ---------- drawing ----------

function color(c, alpha) {
  mgraphics.set_source_rgba(c[0], c[1], c[2], alpha === undefined ? c[3] : alpha);
}

function fit(text, maxWidth) {
  text = String(text);
  if (mgraphics.text_measure(text)[0] <= maxWidth) return text;
  while (text.length > 1 && mgraphics.text_measure(text + '...')[0] > maxWidth) text = text.substring(0, text.length - 1);
  return text + '...';
}

function label(text, x, y, c, maxWidth) {
  color(c);
  mgraphics.move_to(x, y);
  mgraphics.show_text(maxWidth ? fit(text, maxWidth) : String(text));
}

function labelRight(text, rightX, y, c) {
  label(text, rightX - mgraphics.text_measure(String(text))[0], y, c);
}

function hit(id, x, y, w, h, fn) {
  hits.push({ id: id, x: x, y: y, w: w, h: h, fn: fn });
  return st.hover === id;
}

// kind: 'plain' | 'primary' | 'on' (selected segment)
function button(id, text, x, y, w, h, fn, kind, enabled) {
  var live = enabled !== false;
  var hot = live && hit(id, x, y, w, h, fn);
  if (kind === 'primary') color(live ? C.accent : C.button, live ? (hot ? 1 : 0.92) : 1);
  else if (kind === 'on') color(C.accentDim);
  else color(hot ? C.buttonHover : C.button);
  mgraphics.rectangle_rounded(x, y, w, h, 5, 5);
  mgraphics.fill();
  var tw = mgraphics.text_measure(text)[0];
  var tc = !live ? C.faint : (kind === 'primary' ? C.dark : (kind === 'on' ? [1, 0.93, 0.8, 1] : C.text));
  label(text, x + (w - tw) / 2, y + h / 2 + 3.5, tc);
}

// The WaveLeaf mark, as in the app icon: waveform bars whose lengths trace a leaf,
// split by a midrib, with a short stem. Centred on (cx, cy) within a size x size box.
function leafMark(cx, cy, size, c, bg, bars) {
  var g = mgraphics;
  var k = size / 640;
  var axis = 540 * k;
  var half = 196 * k;
  var bw = Math.max(1.2, (axis / bars) * 0.62);
  var d = 0.7071; // the leaf points up and to the right
  cx += 14 * k * d;
  cy -= 14 * k * d;
  function at(along, across) {
    return [cx + d * along + d * across, cy - d * along + d * across];
  }
  function seg(a, b) {
    g.move_to(a[0], a[1]);
    g.line_to(b[0], b[1]);
  }
  try { g.set_line_cap('round'); } catch (e) {}
  color(c);
  g.set_line_width(bw);
  for (var i = 0; i < bars; i++) {
    var t = (i + 0.5) / bars;
    var h = Math.max(0.01, half * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.72)), 0.9) - bw / 2);
    var x = -axis / 2 + t * axis;
    seg(at(x, -h), at(x, h));
  }
  g.stroke();
  color(bg);
  g.set_line_width(Math.max(1, 15 * k));
  seg(at(-axis / 2 - 4 * k, 0), at(axis / 2 - 110 * k, 0));
  g.stroke();
  color(c);
  g.set_line_width(Math.max(1.2, 22 * k));
  seg(at(-axis / 2 - 92 * k, 0), at(-axis / 2 - 40 * k, 0));
  g.stroke();
  try { g.set_line_cap('butt'); } catch (e) {}
}

function checkbox(x, y, on, hot) {
  var g = mgraphics;
  if (on) {
    color(C.accent);
    g.rectangle_rounded(x, y, 10, 10, 3, 3);
    g.fill();
    color(C.dark);
    g.set_line_width(1.5);
    g.move_to(x + 2.3, y + 5.2);
    g.line_to(x + 4.3, y + 7.3);
    g.line_to(x + 7.8, y + 2.8);
    g.stroke();
  } else {
    color(hot ? C.dim : C.faint);
    g.set_line_width(1);
    g.rectangle_rounded(x + 0.5, y + 0.5, 9, 9, 3, 3);
    g.stroke();
  }
}

// hl, when given, marks a stretch being auditioned: { from, to, at } as fractions of the file.
// Bars outside it dim, bars already played turn white.
function waveform(ch, x, y, w, h, on, hl) {
  var g = mgraphics;
  var wv = st.waves[ch];
  var mid = y + h / 2;
  if (!wv) {
    color(C.faint, 0.5);
    g.rectangle(x, mid - 0.5, w, 1);
    g.fill();
    return;
  }
  if (w < 30) {
    // too narrow for a waveform: a small level bar
    var level = wv.peak > 0 ? Math.max(0, Math.min(1, (20 * Math.log(wv.peak) / Math.LN10 + 60) / 60)) : 0;
    color(C.faint, 0.6);
    g.rectangle(x, mid - 1.5, w, 3);
    g.fill();
    color(on ? C.wave : C.waveOff);
    g.rectangle(x, mid - 1.5, w * level, 3);
    g.fill();
    return;
  }
  var n = wv.levels.length;
  var bw = w / n;
  // one pass per colour: 0 = normal, 1 = outside the stretch, 2 = already played
  for (var pass = 0; pass < (hl ? 3 : 1); pass++) {
    color(pass === 2 ? C.played : (pass === 1 ? C.waveOff : (on || hl ? C.wave : C.waveOff)));
    var any = false;
    for (var b = 0; b < n; b++) {
      var kind = 0;
      if (hl) {
        var f = (b + 0.5) / n;
        kind = (f < hl.from || f >= hl.to) ? 1 : (f < hl.at ? 2 : 0);
      }
      if (kind !== pass) continue;
      var a = Math.max(0.5, (wv.levels[b] / 255) * (h / 2));
      g.rectangle(x + b * bw, mid - a, Math.max(1, bw - 0.6), a * 2);
      any = true;
    }
    if (any) g.fill();
  }
}

function peakText(ch) {
  var wv = st.waves[ch];
  if (!wv) return '';
  if (wv.peak < SILENT) return 'silent';
  return (20 * Math.log(wv.peak) / Math.LN10).toFixed(1) + ' dB';
}

// Dashed outline made of short strokes (mgraphics' own dash setting cannot be switched off again).
function dashedFrame(x, y, w, h) {
  var g = mgraphics;
  var step = 6, len = 3, i;
  for (i = 4; i + len <= w - 4; i += step) {
    g.move_to(x + i, y); g.line_to(x + i + len, y);
    g.move_to(x + i, y + h); g.line_to(x + i + len, y + h);
  }
  for (i = 4; i + len <= h - 4; i += step) {
    g.move_to(x, y + i); g.line_to(x, y + i + len);
    g.move_to(x + w, y + i); g.line_to(x + w, y + i + len);
  }
  g.stroke();
}

function drawFileColumn(H, idle) {
  var g = mgraphics;
  // drop target (the dropfile object sits invisibly on top of this area)
  var x = PAD, y = PAD, w = LEFT - PAD * 2, h = H - PAD * 2 - 26;
  color(C.panel);
  g.rectangle_rounded(x, y, w, h, 8, 8);
  g.fill();
  color(C.line);
  g.set_line_width(1);
  dashedFrame(x + 4.5, y + 4.5, w - 9, h - 9);
  leafMark(x + w / 2, y + 36, 40, st.info ? C.wave : C.dim, C.panel, 7);
  g.set_font_size(10);
  var a = st.info ? 'Drop another' : 'Drop a';
  var b = st.info ? 'WAV here' : 'multichannel WAV';
  label(a, x + (w - g.text_measure(a)[0]) / 2, y + 68, C.dim);
  label(b, x + (w - g.text_measure(b)[0]) / 2, y + 81, C.dim);
  button('browse', 'Browse', x, H - PAD - 18, w, 18, browse, 'plain', idle);
}

// Mono and stereo marks: one small ring, or two interlocking rings.
function modeIcon(x, y, stereo, c) {
  var g = mgraphics;
  color(c);
  g.set_line_width(1.3);
  if (stereo) {
    g.ellipse(x + 1.2, y + 2.4, 7.6, 7.6);
    g.stroke();
    g.ellipse(x + 6.2, y + 2.4, 7.6, 7.6);
    g.stroke();
  } else {
    g.ellipse(x + 5, y + 3.7, 5, 5);
    g.stroke();
  }
}

function pairPeakText(ch) {
  var a = st.waves[ch];
  var b = st.waves[st.pairs[ch]];
  if (!a || !b) return '';
  var peak = Math.max(a.peak, b.peak);
  if (peak < SILENT) return 'silent';
  return (20 * Math.log(peak) / Math.LN10).toFixed(1) + ' dB';
}

function drawRows(info, idle) {
  var g = mgraphics;
  var rows = displayRows();
  for (var i = 0; i < rows.length; i++) {
    (function (chan, c) {
      var paired = !!st.pairs[chan];
      var on = st.sel[chan - 1];
      var id = 'row' + chan + ':';
      if (idle && st.hover.indexOf(id) === 0) {
        color(C.rowHover);
        g.rectangle_rounded(c.x + 2, c.y, c.w - 4, ROW_H, 3, 3);
        g.fill();
      }
      var base = c.y + 10;

      // mono / stereo toggle
      var next = chan + 1;
      var canPair = paired || (next <= info.channels.length && !st.pairs[next]);
      var modeHot = idle && canPair && hit(id + 'mode', c.iconX - 2, c.y, 19, ROW_H, function () { togglePair(chan); });
      modeIcon(c.iconX, c.y, paired, paired ? C.accent : (modeHot ? C.text : (canPair ? C.dim : C.faint)));

      var boxHot = idle && hit(id + 'box', c.boxX - 3, c.y, c.nameX - c.boxX - 2, ROW_H, function () { toggleChannel(chan); });
      checkbox(c.boxX, c.y + 1.5, on, boxHot);
      labelRight(paired ? chan + '\u00b7' + st.pairs[chan] : String(chan), c.numRight, base, on ? C.dim : C.faint);

      var nameHot = idle && hit(id + 'name', c.nameX - 4, c.y, c.nameW + 8, ROW_H, function () { beginEdit(chan); });
      if (st.editing !== chan) {
        label(displayName(chan), c.nameX, base, on ? C.text : C.dim, c.nameW);
        if (nameHot) {
          color(C.dim);
          g.rectangle(c.nameX, c.y + ROW_H - 1.5, Math.min(c.nameW, g.text_measure(fit(displayName(chan), c.nameW))[0]), 1);
          g.fill();
        }
      }

      var playing = st.play && st.play.ch === chan;
      var hl = null;
      if (playing) {
        var total = info.duration;
        var elapsed = Math.min(st.play.seconds, (new Date().getTime() - st.play.t0) / 1000);
        hl = { from: st.play.startFraction, to: st.play.startFraction + st.play.seconds / total, at: st.play.startFraction + elapsed / total };
      }
      if (paired) {
        waveform(chan, c.waveX, c.y + 1, c.waveW, 5, on, hl);
        waveform(st.pairs[chan], c.waveX, c.y + 7, c.waveW, 5, on, hl);
      } else {
        waveform(chan, c.waveX, c.y + 1.5, c.waveW, ROW_H - 3, on, hl);
      }
      if (c.dbW) labelRight(paired ? pairPeakText(chan) : peakText(chan), c.dbRight, base, on ? C.dim : C.faint);
      // click the waveform to listen from that point; click again to stop
      var waveHot = idle && c.waveW >= 30 && hit(id + 'wave', c.waveX, c.y, c.waveW, ROW_H, function (mx) { previewAt(chan, (mx - c.waveX) / c.waveW); });
      if (playing) {
        color([1, 1, 1, 1]);
        g.rectangle(Math.min(c.waveX + c.waveW - 1.5, c.waveX + c.waveW * hl.at), c.y, 1.5, ROW_H);
        g.fill();
      } else if (waveHot) {
        color(C.text, 0.45);
        g.rectangle(Math.max(c.waveX, Math.min(c.waveX + c.waveW - 1, st.hoverX)), c.y, 1, ROW_H);
        g.fill();
      }
    })(rows[i], cell(i));
  }
}

function paint() {
  var W = size()[0];
  var H = size()[1];
  var g = mgraphics;
  hits = [];
  color(C.bg);
  g.rectangle(0, 0, W, H);
  g.fill();
  g.select_font_face(FONT);
  g.set_font_size(10);

  var idle = st.phase === 'idle';
  var info = st.info;
  drawFileColumn(H, idle);

  var px = LEFT;
  var pw = W - LEFT - PAD;

  // header
  if (info) {
    var parts = [info.channelCount + ' ch', info.bits + '-bit' + (info.isFloat ? ' float' : ''), (info.sampleRate / 1000) + ' kHz', formatDuration(info.duration)];
    if (info.recorder) parts.push(info.recorder);
    if (info.scene || info.take) parts.push('Sc ' + (info.scene || '-') + ' Tk ' + (info.take || '-'));
    var head = parts.join('   ');
    var hw = g.text_measure(head)[0];
    g.set_font_size(11);
    label(info.fileName, px + 2, 19, C.text, pw - hw - 20);
    g.set_font_size(10);
    labelRight(head, px + pw - 2, 19, C.dim);
  } else {
    g.set_font_size(11);
    label('WaveLeaf', px + 2, 19, C.text);
    var nw = g.text_measure('WaveLeaf')[0];
    g.set_font_size(10);
    label('Multichannel WAV importer', px + 10 + nw, 19, C.dim);
  }

  // channel panel
  color(C.panel);
  g.rectangle_rounded(px, GRID_Y - 4, pw, ROWS * ROW_H + 8, 6, 6);
  g.fill();
  if (info) {
    drawRows(info, idle);
  } else {
    var msg = st.ready ? 'Drop a recording on the left, or click Browse.' : st.status;
    var sub = st.ready ? 'Each channel becomes its own track, aligned and unwarped.' : '';
    var my = GRID_Y + (ROWS * ROW_H) / 2;
    label(msg, px + (pw - g.text_measure(msg)[0]) / 2, my - 2, st.ready ? C.text : C.dim);
    label(sub, px + (pw - g.text_measure(sub)[0]) / 2, my + 13, C.dim);
  }

  // bottom bar
  var by = H - PAD - 18;
  var x = px;
  button('all', 'All', x, by, 30, 18, function () { selectAll(true); }, 'plain', idle && !!info);
  x += 34;
  button('none', 'None', x, by, 38, 18, function () { selectAll(false); }, 'plain', idle && !!info);
  x += 50;
  label('Place at', x, by + 12.5, C.dim);
  x += g.text_measure('Place at')[0] + 6;
  button('posStart', 'Start', x, by, 40, 18, function () { setPosition(false); }, st.atCursor ? 'plain' : 'on', idle);
  x += 42;
  button('posCursor', 'Playhead', x, by, 58, 18, function () { setPosition(true); }, st.atCursor ? 'on' : 'plain', idle);
  x += 58 + 12;

  var count = selectedCount();
  var importW = 104;
  var importText = st.phase === 'extracting' ? 'Cancel' : (st.phase === 'importing' ? 'Importing' : (count ? 'Import ' + count + (count === 1 ? ' track' : ' tracks') : 'Import'));
  var canImport = !!info && (st.phase === 'extracting' || (idle && count > 0));
  button('import', importText, px + pw - importW, by, importW, 18, startExtract, st.phase === 'extracting' ? 'plain' : 'primary', canImport);

  var sw = px + pw - importW - 10 - x;
  if (st.phase !== 'idle') {
    var tw = Math.min(sw * 0.45, g.text_measure(st.status)[0] + 8);
    label(st.status, x, by + 12.5, C.dim, tw);
    var bx = x + tw + 4;
    color(C.dark);
    g.rectangle_rounded(bx, by + 7, sw - tw - 4, 4, 2, 2);
    g.fill();
    color(C.accent);
    g.rectangle_rounded(bx, by + 7, Math.max(4, (sw - tw - 4) * Math.max(0, Math.min(1, st.progress))), 4, 2, 2);
    g.fill();
  } else if (info) {
    label(st.status, x, by + 12.5, C[st.statusKind] || C.dim, sw);
  }
}

function hitAt(x, y) {
  for (var i = hits.length - 1; i >= 0; i--) {
    var h = hits[i];
    if (x >= h.x && x < h.x + h.w && y >= h.y && y < h.y + h.h) return h;
  }
  return null;
}

function onclick(x, y) {
  if (st.editing) commitEdit();
  var h = hitAt(x, y);
  if (h) h.fn(x, y);
}

function onidle(x, y) {
  var h = hitAt(x, y);
  var id = h ? h.id : '';
  var overWave = id.indexOf(':wave') > 0;
  if (id !== st.hover || (overWave && x !== st.hoverX)) {
    st.hover = id;
    st.hoverX = x;
    mgraphics.redraw();
  }
}

function onidleout() {
  if (st.hover) {
    st.hover = '';
    mgraphics.redraw();
  }
}

function onresize() {
  mgraphics.redraw();
}

// After this script is (re)loaded, ask the engine for the current file again.
var resendTask = new Task(function () { outlet(0, 'resend'); }, this);
resendTask.schedule(300);

// DEV-AUTOTEST (see waveleaf.node.js)
function wl_autotest(mode) {
  if (mode === 'manual') return;
  if (mode === 'edit') {
    beginEdit(3);
    return;
  }
  if (mode === 'preview') {
    previewAt(3, 0.4, 8);
    return;
  }
  if (mode === 'previewtime') {
    st.measureNext = true;
    previewAt(3, 0.4, 2);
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
