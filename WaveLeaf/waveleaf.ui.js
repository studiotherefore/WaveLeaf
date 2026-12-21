// WaveLeaf: device interface and Live integration (jsui, ES5).
// Inlet: messages from node.script. Outlet 0: to node.script. Outlet 1: bang opens the file dialog.
autowatch = 1;
inlets = 1;
outlets = 2;

mgraphics.init();
mgraphics.relative_coords = 0;
mgraphics.autofill = 0;

var ROWS = 8;
var ROW_H = 14;
var COL_W = 132;
var GRID_Y = 24;
var MAX_CH = 32;

var C = {
  bg: [0.13, 0.13, 0.13, 1],
  panel: [0.18, 0.18, 0.18, 1],
  text: [0.82, 0.82, 0.82, 1],
  dim: [0.5, 0.5, 0.5, 1],
  accent: [1.0, 0.68, 0.2, 1],
  ok: [0.45, 0.8, 0.5, 1],
  bad: [1.0, 0.42, 0.38, 1],
  button: [0.27, 0.27, 0.27, 1],
  off: [0.09, 0.09, 0.09, 1]
};

var st = {
  ready: false,
  info: null,
  sel: [],        // sel[i] true if channel i+1 is selected
  pairs: {},      // pairs[left] = right
  names: {},      // names[channel] = custom name typed by the user
  editing: 0,     // channel whose name is being edited, or 0
  atCursor: false,
  phase: 'idle',  // idle | extracting | importing
  progress: 0,
  status: 'Starting engine...',
  statusKind: 'dim'
};
var hits = [];
var job = null;
var stepTask = null;

// ---------- messages from node.script ----------

function wl_ready() {
  st.ready = true;
  if (!st.info) setStatus('Drop a multichannel WAV on the box at left, or click Browse.', 'dim');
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
  endEdit();
  var i;
  for (i = 0; i < info.channels.length; i++) st.sel.push(true);
  for (i = 0; i < info.pairs.length; i++) {
    if (info.pairs[i] && info.pairs[i].left) st.pairs[info.pairs[i].left] = info.pairs[i].right;
  }
  st.phase = 'idle';
  if (info.channelCount > MAX_CH) setStatus('This file has ' + info.channelCount + ' channels; only the first ' + MAX_CH + ' are shown.', 'bad');
  else if (info.warnings.length && info.warnings[0]) setStatus(String(info.warnings[0]), 'bad');
  else setStatus('Click a name to rename it, ST to join two channels as stereo.', 'dim');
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

var pendingOutputs = [];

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
  // returns the left channel of the pair this channel is the right half of, or 0
  for (var k in st.pairs) if (st.pairs[k] === ch) return parseInt(k, 10);
  return 0;
}

function selectedCount() {
  var n = 0;
  if (!st.info) return 0;
  for (var i = 0; i < st.info.channels.length; i++) {
    var ch = i + 1;
    if (partnerOf(ch)) continue;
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

// ---------- renaming (a textedit box moved over the clicked row) ----------

function nameBox() {
  return this.patcher.getnamed('wlname');
}

function beginEdit(ch) {
  if (st.phase !== 'idle' || !st.info) return;
  commitEdit();
  var tb = nameBox();
  if (!tb) return;
  var i = ch - 1;
  var x = 8 + Math.floor(i / ROWS) * COL_W + 28;
  var y = GRID_Y + (i % ROWS) * ROW_H - 1;
  var origin = box.getboxattr('presentation_rect');
  st.editing = ch;
  tb.setboxattr('presentation_rect', origin[0] + x, origin[1] + y, COL_W - 58, 16);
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
  setStatus('Click a name to rename it, ST to join two channels as stereo.', 'dim');
}

// ---------- actions ----------

function browse() {
  if (st.phase !== 'idle') return;
  outlet(1, 'bang');
}

function toggleChannel(ch) {
  if (st.phase !== 'idle') return;
  st.sel[ch - 1] = !st.sel[ch - 1];
  mgraphics.redraw();
}

function togglePair(ch) {
  if (st.phase !== 'idle' || !st.info) return;
  commitEdit();
  if (st.pairs[ch]) {
    delete st.pairs[ch];
  } else {
    var next = ch + 1;
    if (next > st.info.channels.length || partnerOf(ch) || st.pairs[next]) return;
    st.pairs[ch] = next;
    st.sel[next - 1] = st.sel[ch - 1];
  }
  mgraphics.redraw();
}

function selectAll(on) {
  if (st.phase !== 'idle' || !st.info) return;
  for (var i = 0; i < st.sel.length; i++) st.sel[i] = on;
  mgraphics.redraw();
}

function togglePosition() {
  if (st.phase !== 'idle') return;
  st.atCursor = !st.atCursor;
  mgraphics.redraw();
}

function startExtract() {
  if (st.phase === 'extracting') {
    outlet(0, 'cancel');
    return;
  }
  if (st.phase !== 'idle' || !st.info) return;
  commitEdit();
  if (!selectedCount()) {
    setStatus('Select at least one channel.', 'bad');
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
  // keep unselected pairs out of auto-pairing in the engine: pairs are explicit
  st.phase = 'extracting';
  st.progress = 0;
  setStatus('Splitting audio...', 'dim');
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
  setStatus('Creating tracks...', 'dim');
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
  setStatus('Importing ' + (job.i + 1) + ' of ' + job.outputs.length + ': ' + out.name, 'dim');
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
  else setStatus('Imported ' + total + ' track' + (total === 1 ? '' : 's') + ', Warp off, aligned. Verified.', 'ok');
}

function importFailed(message) {
  cancelSteps();
  st.phase = 'idle';
  setStatus(message, 'bad');
}

// ---------- drawing ----------

function color(c) {
  mgraphics.set_source_rgba(c[0], c[1], c[2], c[3]);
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

function button(text, x, y, w, h, fn, lit, enabled) {
  color(lit ? C.accent : C.button);
  mgraphics.rectangle_rounded(x, y, w, h, 4, 4);
  mgraphics.fill();
  var tw = mgraphics.text_measure(text)[0];
  label(text, x + (w - tw) / 2, y + h - 5, lit ? [0, 0, 0, 1] : (enabled === false ? C.dim : C.text));
  if (enabled !== false) hits.push({ x: x, y: y, w: w, h: h, fn: fn });
}

// The WaveLeaf mark: a small leaf with a midrib, drawn in a 12 x 12 box.
function leaf(x, y) {
  var g = mgraphics;
  color(C.ok);
  g.move_to(x, y + 12);
  g.curve_to(x, y + 4, x + 4, y, x + 12, y);
  g.curve_to(x + 12, y + 8, x + 8, y + 12, x, y + 12);
  g.close_path();
  g.fill();
  color(C.bg);
  g.set_line_width(1);
  g.move_to(x + 1, y + 11);
  g.line_to(x + 8.5, y + 3.5);
  g.stroke();
}

function paint() {
  var W = box.rect[2] - box.rect[0];
  var H = box.rect[3] - box.rect[1];
  var g = mgraphics;
  hits = [];
  color(C.bg);
  g.rectangle(0, 0, W, H);
  g.fill();
  g.select_font_face('Arial');
  g.set_font_size(10);

  var idle = st.phase === 'idle';
  var info = st.info;

  // header
  if (info) {
    var head = info.channelCount + ' ch  ' + info.bits + '-bit' + (info.isFloat ? ' float' : '') + '  ' + (info.sampleRate / 1000) + ' kHz  ' + formatDuration(info.duration);
    if (info.recorder) head += '  ' + info.recorder;
    if (info.scene || info.take) head += '  Sc ' + (info.scene || '-') + ' Tk ' + (info.take || '-');
    var hw = g.text_measure(head)[0];
    leaf(8, 4);
    label(info.fileName, 26, 14, C.text, W - hw - 48);
    label(head, W - hw - 8, 14, C.dim);
  } else {
    leaf(8, 4);
    label('WaveLeaf', 26, 14, C.text);
    label('Multichannel WAV importer', 34 + mgraphics.text_measure('WaveLeaf')[0], 14, C.dim);
  }
  color(C.panel);
  g.rectangle(4, GRID_Y - 4, W - 8, ROWS * ROW_H + 8);
  g.fill();

  // channel grid
  if (info) {
    var n = Math.min(info.channels.length, MAX_CH);
    for (var i = 0; i < n; i++) {
      var ch = i + 1;
      var col = Math.floor(i / ROWS);
      var row = i % ROWS;
      var x = 8 + col * COL_W;
      var y = GRID_Y + row * ROW_H;
      var left = partnerOf(ch);
      var on = left ? st.sel[left - 1] : st.sel[i];
      if (left) {
        label(ch < 10 ? ' ' + ch : '' + ch, x + 14, y + 11, C.dim);
        label('right of ' + left, x + 30, y + 11, C.dim, COL_W - 60);
        continue;
      }
      // checkbox
      color(on ? C.accent : C.off);
      g.rectangle(x, y + 2, 10, 10);
      g.fill();
      (function (c) {
        hits.push({ x: x, y: y, w: 28, h: ROW_H, fn: function () { toggleChannel(c); } });
        hits.push({ x: x + 28, y: y, w: COL_W - 58, h: ROW_H, fn: function () { beginEdit(c); } });
      })(ch);
      label(ch < 10 ? ' ' + ch : '' + ch, x + 14, y + 11, C.dim);
      var paired = !!st.pairs[ch];
      var nm = displayName(ch);
      label(nm, x + 30, y + 11, on ? C.text : C.dim, COL_W - 60);
      // stereo link
      if (paired || (ch < info.channels.length && !st.pairs[ch + 1])) {
        label('ST', x + COL_W - 26, y + 11, paired ? C.accent : [0.35, 0.35, 0.35, 1]);
        (function (c) {
          hits.push({ x: x + COL_W - 30, y: y, w: 26, h: ROW_H, fn: function () { togglePair(c); } });
        })(ch);
      }
    }
  } else {
    label(st.status, 14, GRID_Y + 20, C[st.statusKind] || C.dim, W - 28);
  }

  // bottom bar
  var by = H - 24;
  button('Browse', 4, by, 50, 18, browse, false, idle);
  button('All', 58, by, 30, 18, function () { selectAll(true); }, false, idle && !!info);
  button('None', 92, by, 36, 18, function () { selectAll(false); }, false, idle && !!info);
  button(st.atCursor ? 'At playhead' : 'At 1.1.1', 132, by, 68, 18, togglePosition, false, idle);
  var importText = st.phase === 'extracting' ? 'Cancel' : 'Import';
  button(importText, W - 64, by, 60, 18, startExtract, idle && !!info && selectedCount() > 0, st.phase !== 'importing' && !!info);

  var sx = 208;
  var sw = W - 64 - sx - 8;
  if (st.phase === 'extracting') {
    color(C.off);
    g.rectangle(sx, by + 6, sw, 6);
    g.fill();
    color(C.accent);
    g.rectangle(sx, by + 6, sw * st.progress, 6);
    g.fill();
  } else if (info) {
    label(st.status, sx, by + 13, C[st.statusKind] || C.dim, sw);
  }
}

function onclick(x, y) {
  if (st.editing) commitEdit();
  for (var i = hits.length - 1; i >= 0; i--) {
    var h = hits[i];
    if (x >= h.x && x < h.x + h.w && y >= h.y && y < h.y + h.h) {
      h.fn();
      return;
    }
  }
}

function onresize() {
  mgraphics.redraw();
}

// DEV-AUTOTEST (see waveleaf.node.js)
function wl_autotest(mode) {
  if (mode === 'manual') return;
  if (mode === 'edit') {
    beginEdit(3);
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
