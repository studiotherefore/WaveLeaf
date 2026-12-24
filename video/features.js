// Everything between the opening and the end card, as one continuous shot. t is seconds from the start of
// the video; the moments come from timeline.js.
var WHOLE = { cx: 332, cy: 77, ax: 320, ay: 150, s: 0.92 };           // the complete interface
var BUTTON = { cx: 332, cy: 80, ax: 117, ay: 142, s: 1.5 };           // close to the Import button
var BELOW = { cx: 332, cy: 77, ax: 320, ay: 262, s: 0.92 };           // under the tracks
var AWAY = { cx: 332, cy: 77, ax: 320, ay: 470, s: 0.92 };
var LIST = { cx: 332, cy: 80, ax: 337, ay: 146, s: 1.4 };             // close to the names of many channels
var FACE = '"Inter Tight", sans-serif';
var DUR = FOREST.info.duration, R0 = FOREST.range.start, R1 = FOREST.range.end;
var DEV_WAVE = [143, 189, 153], DEV_GREY = [77, 77, 77], DEV_TEXT = [181, 181, 181];

// ---- the rows: each single channel or pair of the demo recording ----
var ROWS = (function () {
  var rows = [], right = {};
  FOREST.info.pairs.forEach(function (p) { right[p.left] = p; });
  for (var c = 1; c <= FOREST.info.channelCount; c++) {
    var p = right[c];
    rows.push({ key: p ? p.name : FOREST.info.channels[c - 1].name, name: '', ch: p ? [c - 1, p.right - 1] : [c - 1] });
    if (p) c++;
  }
  return rows;
})();
function said(what) { return FOREST.lines.filter(function (l) { return l.video === what; })[0]; }
var SPOKEN = ROWS.map(function (r) { return r.key; }).indexOf(said('listen').track);     // the row listened to first
var ROOM = ROWS.map(function (r) { return r.ch.length; }).lastIndexOf(2);                  // and the one compared with it
function rowColor(i) { return mixc(LOW, HIGH, (i + 0.5) / ROWS.length); }

// ---- drawing on a layer of its own, so that fading and cutting leave the rest alone ----
var layers = [], depth = 0;
function layer(g, alpha, draw) {
  if (alpha <= 0) return;
  var c = layers[depth] || (layers[depth] = document.createElement('canvas'));
  if (c.width !== g.canvas.width || c.height !== g.canvas.height) { c.width = g.canvas.width; c.height = g.canvas.height; }
  var q = c.getContext('2d');
  q.save(); q.setTransform(1, 0, 0, 1, 0, 0); q.clearRect(0, 0, c.width, c.height); q.setTransform(g.getTransform());
  depth++; draw(q); depth--; q.restore();
  g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha *= alpha; g.drawImage(c, 0, 0); g.restore();
}
function rub(g, x0, y0, x1, y1, r) {
  var l = g.createLinearGradient(x0, y0, x1, y1); l.addColorStop(0, 'rgba(0,0,0,0)'); l.addColorStop(1, '#000');
  g.save(); g.globalCompositeOperation = 'destination-out'; g.fillStyle = l; g.fillRect(r[0], r[1], r[2], r[3]); g.restore();
}
function fadeEdges(g, left, right, below) {
  if (left > 1) rub(g, left, 0, 0, 0, [0, 0, left, 360]);
  if (right > 1) rub(g, 640 - right, 0, 640, 0, [640 - right, 0, right, 360]);
  if (below > 1) rub(g, 0, 324 - below, 0, 324, [0, 324 - below, 640, 36 + below]);
}
function text(g, s, x, y, size, c, align, a, room, id) { // room: the width it has to fit in. id: its name for the preview page
  if (a !== undefined && a <= 0) return;
  g.font = '500 ' + size + 'px ' + FACE;
  var w = room ? g.measureText(s).width : 0;
  if (w > room) { size *= room / w; g.font = '500 ' + size + 'px ' + FACE; w = room; }
  if (id) touch(g, id, s, align === 'center' ? x - w / 2 : x, y, size, a === undefined ? 1 : a);
  g.textAlign = align || 'left'; g.fillStyle = rgb(c, a); g.fillText(s, x, y); g.textAlign = 'left';
}
// Fades in at a and out before b
function during(t, a, b, soft) { soft = soft || 0.3; return Math.min(ease(t, a, a + soft), 1 - ease(t, b - soft, b)); }
// A caption from text.json, from second a to second b
function caption(g, t, a, b, key) { var v = during(t, a, b, 0.4); if (v > 0) centred(g, words('captions', key), 338 + 5 * (1 - ease(t, a, a + 0.5)), 21, WHITE, v, 'captions/' + key); }
// What is said, while it is said. from: the moment of the recording that plays at second start of the video
function subtitles(g, t, start, stop, from) {
  FOREST.lines.forEach(function (l) {
    var a = start + l.from - from, b = Math.min(stop, start + l.to - from + 0.7);
    if (a < start - 0.05 || a > stop - 0.5) return;
    var s = l.text.replace(/\[[^\]]*\] ?/g, '').replace(/\.\.\./g, '\u2026').replace(/'/g, '\u2019').trim();
    text(g, s ? '\u201c' + s + '\u201d' : '', 320, 303, 13.5, SOFT, 'center', during(t, a, b, 0.25), 592, 'spoken/' + l.file);
  });
}
function pointer(g, x, y, press, a) {
  if (a <= 0) return;
  g.save(); g.globalAlpha *= a; g.translate(x, y); g.scale(1.1 * (1 - 0.14 * press), 1.1 * (1 - 0.14 * press)); g.beginPath();
  [[0,0],[0,17],[4,13.4],[6.6,19.4],[9.4,18.2],[6.8,12.4],[12,12]].forEach(function (p, i) { g[i ? 'lineTo' : 'moveTo'](p[0], p[1]); });
  g.closePath(); g.fillStyle = '#fff'; g.fill(); g.strokeStyle = '#1a1c1b'; g.lineWidth = 1.2; g.stroke(); g.restore();
}
function ring(g, t, when, x, y) {
  var v = span(t, when, when + 0.45); if (v <= 0 || v >= 1) return;
  g.strokeStyle = 'rgba(255,255,255,' + 0.55 * (1 - v) + ')'; g.lineWidth = 1.5; g.beginPath(); g.arc(x, y, 3 + 15 * out(v, 0, 1), 0, 7); g.stroke();
}
function press(t, when) { return Math.min(ease(t, when - 0.1, when), 1 - ease(t, when + 0.05, when + 0.22)); }
// The pointer's way: [time, x, y] stops; it rests at each until the next departure time
function way(t, stops) {
  var x = stops[0][1], y = stops[0][2];
  for (var i = 1; i < stops.length; i++) { var v = ease(t, stops[i][3], stops[i][0]); x = mix(x, stops[i][1], v); y = mix(y, stops[i][2], v); }
  return [x, y];
}

// ---- the rows, somewhere between their place in the interface (k = 0) and the full frame (k = 1) ----
var RX = 136, RW = 474, RTOP = 32, RH = 58;
function RT(s) { return RX + RW * s / DUR; }
function RY(i) { return RTOP + RH * (i + 0.5); }
// o: the interface's view. how: { quiet: [per row], panel: [per row], play: { row, from, at }, range: [from, to], labels }
function drawRows(g, o, grown, how) {
  var play = how.play, range = how.range, k = grown(ROWS.length - 1), topL = at(o, UI.forest.WAVE_X, 31);
  var X = function (s, v) { return mix(at(o, UI.forest.WAVE_X + UI.forest.WAVE_W * s / DUR, 0)[0], RT(s), v); };
  if (range) {
    var y0 = mix(topL[1], RTOP, k), h0 = mix(13 * ROWS.length * o.s, RH * ROWS.length, k), a0 = X(range[0], k), b0 = X(range[1], k);
    g.fillStyle = 'rgba(255,255,255,.06)'; g.fillRect(a0, y0, b0 - a0, h0);
  }
  ROWS.forEach(function (row, i) {
    var v = grown(i), d = at(o, UI.forest.cell(0).nameX, 31 + 13 * i + 6.5), y = mix(d[1], RY(i), v), quiet = how.quiet ? how.quiet[i] : 0, panel = how.panel ? how.panel[i] : 0;
    var lit = mixc(DEV_WAVE, rowColor(i), v), grey = mixc(DEV_GREY, GREY, v), x0 = X(0, v), w = X(DUR, v) - x0, fade = 1 - 0.55 * quiet;
    if (panel > 0) { g.fillStyle = 'rgba(255,255,255,' + 0.055 * panel + ')'; g.beginPath(); g.roundRect(20, RY(i) - RH / 2 + 1, 600, RH - 2, 6); g.fill(); }
    text(g, row.name, mix(d[0], 34, v), y + mix(3.5 * o.s, 6, v), mix(9.3 * o.s, 17, v), mixc(DEV_TEXT, WHITE, v), 'left', 1 - 0.5 * quiet, mix(124 * o.s, 94, v), 'names/' + row.key);
    row.ch.forEach(function (ch, half) {
      var two = row.ch.length > 1, yy = y + (two ? mix((half ? 3 : -3) * o.s, half ? 12 : -12, v) : 0);
      var tall = mix((two ? 5 : 10) * o.s, two ? 21 : 46, v) / 2, n = FOREST.peaks[ch].length, step = w / n, bw = mix(Math.max(o.s, step - 0.6 * o.s), step - 1.1, v);
      function stretch(a, b, c, alpha) {
        if (b <= a) return;
        g.save(); g.beginPath(); g.rect(X(a, v) - (a ? 0 : 5), yy - 40, X(b, v) - X(a, v) + (a ? 0 : 5) + (b >= DUR ? 5 : 0), 80); g.clip();
        g.fillStyle = rgb(c, alpha); g.beginPath();
        for (var q = 0; q < n; q++) { var e = Math.max(mix(0.5 * o.s, 1, v), shown(FOREST.peaks[ch][q]) / 255 * tall); g.roundRect(x0 + q * step, yy - e, bw, e * 2, Math.min(1, e) * v); }
        g.fill(); g.restore();
      }
      if (range) { var rest = mixc(lit, grey, how.chosen); stretch(0, range[0], rest, 1); stretch(range[0], range[1], lit, 1); stretch(range[1], DUR, rest, 1); }
      else if (play && play.row === i) { stretch(0, play.from, mixc(lit, grey, play.on), 1); stretch(play.from, play.at, mixc(lit, [245, 250, 245], play.on), 1); stretch(play.at, DUR, lit, 1); }
      else stretch(0, DUR, lit, fade);
    });
    if (play && play.row === i) { g.fillStyle = 'rgba(255,255,255,' + play.on + ')'; g.fillRect(RT(play.at) - 1, RY(i) - 27, 2, 54); }
  });
  if (range) {
    g.fillStyle = ORANGE; [a0, b0].forEach(function (x) { var lw = mix(o.s, 2, k); g.fillRect(x - lw / 2, y0, lw, h0); });
    if (how.labels > 0) {
      g.globalAlpha = how.labels;
      var gap = b0 - a0, mid = Math.max(0, 44 - gap) / 2;
      [range[0], range[1]].forEach(function (s, i) { text(g, clockText(s), (i ? b0 : a0) + (i ? mid : -mid), 281, 15, [245, 176, 94], 'center'); });
      text(g, gap > 110 ? (range[1] - range[0]).toFixed(1) + ' s' : '', (a0 + b0) / 2, 281, 13, SOFT, 'center', span(gap, 110, 130));
      g.globalAlpha = 1;
    }
  }
}
function glide(t, a, b) { var v = span(t, a, b); return v * v * (3 - 2 * v); }
function clockText(s) { var m = Math.floor(s / 60), r = (s - m * 60).toFixed(1); return m + ':' + (r < 10 ? '0' : '') + r; }

// ---- the tracks in the Arrangement ----
var TX = 120, TW = 490;
function clipBars(g, i, x, y, w, h, c, dim, played) {
  var n = 140, row = ROWS[i];
  row.ch.forEach(function (ch, half) {
    var f = FOREST.fine[ch], a = R0 / DUR * f.length, b = R1 / DUR * f.length, two = row.ch.length > 1, tall = (h / (two ? 2 : 1)) * 0.42, yy = y + (two ? (half ? h * 0.23 : -h * 0.23) : 0), step = w / n;
    for (var pass = 0; pass < 2; pass++) {
      g.fillStyle = rgb(c, pass ? 1 - dim : 1); g.beginPath();
      for (var q = 0; q < n; q++) {
        if ((q / n < played) === !!pass) continue;
        var m = 0; for (var s = Math.floor(a + (b - a) * q / n); s < a + (b - a) * (q + 1) / n; s++) m = Math.max(m, f[s] || 0);
        var e = Math.max(0.6, shown(m) / 255 * tall); g.roundRect(x + q * step, yy - e, step * 0.66, e * 2, Math.min(e, step * 0.3));
      }
      g.fill();
    }
  });
}
function drawTracks(g, t, a) {
  var full = ease(t, CUT.settle, CUT.settled), gone = a < 1 ? -10 * (1 - a) : 0;
  var played = span(t, CUT.play, CUT.play + R1 - R0), on = ease(t, CUT.play - 0.1, CUT.play + 0.25);
  layer(g, a, function (g) {
    g.translate(0, gone);
    if (full > 0) for (var s = 0; s <= R1 - R0; s += 5) {
      var lx = TX + 5 + (TW - 10) * s / (R1 - R0);
      text(g, '0:' + (s < 10 ? '0' : '') + s, lx + 4, 30, 11, [141, 150, 143], 'left', full);
      g.fillStyle = 'rgba(255,255,255,' + 0.12 * full + ')'; g.fillRect(lx, 20, 1, 16 + 240 * full);
    }
    ROWS.forEach(function (row, i) {
      var start = CUT.fly + i * CUT.flyEach, v = ease(t, start, start + CUT.flyLen), lane = ease(t, start + 0.25, start + CUT.flyLen);
      if (t < start) return;
      var h = mix(34, 53, full), y = mix(18 + i * 38, 38 + i * 58, full), mid = y + h / 2;
      g.fillStyle = 'rgba(255,255,255,' + 0.05 * lane + ')'; g.beginPath(); g.roundRect(24, y, 592, h, 4); g.fill();
      text(g, row.name, 36, mid + 5, 15, WHITE, 'left', lane, 78, 'names/' + row.key);
      // the clip leaves its row in the interface
      var from = at(BELOW, UI.forest.WAVE_X + UI.forest.WAVE_W * R0 / DUR, 31 + 13 * i + 6.5), fw = UI.forest.WAVE_W * (R1 - R0) / DUR * BELOW.s;
      var x = mix(from[0], TX, v), w = mix(fw, TW, v), ch = mix(12, h - 6, v), cy = mix(from[1], mid, v) - 14 * Math.sin(Math.PI * v) * (1 - v), c = mixc(DEV_WAVE, rowColor(i), v);
      g.save(); g.shadowColor = 'rgba(0,0,0,' + 0.45 * Math.sin(Math.PI * v) + ')'; g.shadowBlur = 24; g.fillStyle = rgb(mixc([40, 52, 44], [44, 60, 48], v), span(t, start, start + 0.2)); g.beginPath(); g.roundRect(x, cy - ch / 2, w, ch, 3); g.fill(); g.restore();
      clipBars(g, i, x + 5 * v, cy, w - 10 * v, ch, c, 0.5 * on, played);
    });
    if (on > 0) { g.fillStyle = 'rgba(255,255,255,' + on + ')'; g.fillRect(TX + 5 + (TW - 10) * played - 0.75, 20, 1.5, 250); }
  });
}

// ---- the file on its way to the drop box ----
function fileChip(g, x, y, s, a) {
  if (a <= 0) return;
  g.save(); g.globalAlpha *= a; g.translate(x, y); g.scale(s, s); g.save(); g.shadowColor = 'rgba(0,0,0,.5)'; g.shadowBlur = 26; g.shadowOffsetY = 12;
  g.fillStyle = '#e9eeea'; g.beginPath(); g.roundRect(-18, -20, 150, 30, 5); g.fill(); g.restore();
  g.fillStyle = '#4d8f5b'; [5, 11, 16, 9, 14, 6].forEach(function (h, i) { g.beginPath(); g.roundRect(-8 + i * 4, -5 - h / 2, 2.4, h, 1.2); g.fill(); });
  text(g, shownName('names', FOREST.info.fileName), 22, -0.8, 12, [29, 33, 30], 'left', 1, 104, 'names/' + FOREST.info.fileName); g.restore();
}

function features(g, t) {
  var c = CUT, w = UI.forest, st = w.st, i;
  // ---- the interface: what it shows ----
  var intro = ease(t, 6.55, 7.6), loaded = t >= c.loaded;
  st.range = t >= c.sink ? { start: R0, end: R1 } : null;
  st.leaf = Math.min(w.LEAF_LENGTH, t - c.loaded + w.LEAF_FROM); // the leaf moves when the recording drops in
  st.phase = 'idle'; st.statusKind = 'dim'; st.status = w.HINT; st.progress = 0;
  if (t >= c.click && t < c.fly) { st.phase = 'extracting'; st.status = 'Splitting audio'; st.progress = span(t, c.click, c.fly); }
  else if (t >= c.fly && t < c.landed) { i = Math.min(ROWS.length - 1, Math.floor((t - c.fly) / c.flyEach)); st.phase = 'importing'; st.status = 'Importing ' + ROWS[i].name; st.progress = span(t, c.fly, c.landed); }
  else if (t >= c.landed) { st.statusKind = 'ok'; st.status = 'Imported ' + ROWS.length + ' tracks, aligned, Warp off.'; }
  FOREST.peaks.forEach(function (p, n) { // the waveforms come up one after the other
    var v = out(t, c.loaded + 0.12 + n * 0.09, c.loaded + 0.75 + n * 0.09);
    st.waves[n + 1].levels = p.map(function (x) { return shown(x) * v; });
  });

  // ---- the interface: where it is ----
  var near = ease(t, c.sink + 0.25, c.sunk), back = ease(t, c.click + 0.15, c.fly + 0.15), off = ease(t, c.settle - 0.1, c.settled - 0.1);
  var view = between(between(between(WHOLE, BUTTON, near), BELOW, back), AWAY, off);
  // how far each row has grown: one after the other on the way out, together on the way back
  var grown = function (r) { return Math.min(ease(t, c.grow + 0.1 * r, c.grown - 0.3 + 0.1 * r), 1 - ease(t, c.sink, c.sunk - 0.15)); };
  var opened = Math.min(ease(t, c.grow + 0.1, c.grow + 0.9), 1 - ease(t, c.sink + 0.45, c.sunk - 0.1));
  var lifted = t >= c.grow && t < c.sunk + 0.15;

  if (t < c.settled) layer(g, Math.min(1 - opened, ease(t, 6.45, 6.95)), function (g) {
    drawDevice(g, loaded ? w : UI.empty, view);
    if (t < 7.9) { var lp = at(WHOLE, 28, 22); g.fillStyle = 'rgba(24,24,24,' + (1 - ease(t, 7.3, 7.8)) + ')'; g.fillRect(lp[0], lp[1], 46 * WHOLE.s, 46 * WHOLE.s); } // its own leaf waits for the one from the opening
    if (intro < 1) { // it opens from the drop box towards the right, with a soft edge
      var edge = mix(at(WHOLE, 96, 0)[0], 760, intro);
      rub(g, edge - mix(20, 120, intro), 0, edge, 0, [edge - mix(20, 120, intro), 0, 900, 360]);
    }
    if (lifted) { var nameX = w.cell(0).nameX, r = at(view, nameX - 4, 30), n = 1 - ease(t, c.sunk, c.sunk + 0.15); g.fillStyle = 'rgba(24,24,24,' + n + ')'; g.fillRect(r[0], r[1], (598 - nameX) * view.s, 13 * ROWS.length * view.s + view.s); }
    fadeEdges(g, 90 * Math.min(near, 1 - back), 0, 74 * Math.min(back, 1 - off));
  });

  // ---- the leaf shrinks into the drop box, and the name leaves ----
  if (t < 7.9) {
    var k = 0.29, width = 146 + 24 + nameWidth(1), left = 320 - width / 2, go = ease(t, 6.05, 7.15), leaf = at(WHOLE, 51.6, 45.4), small1 = 0.0625 * WHOLE.s;
    layer(g, 1 - ease(t, 6.05, 6.5), function (g) { name(g, left + 146 + 24 - 14 * ease(t, 6, 6.5), 180 + CAP / 2, 1, 99, 0); });
    layer(g, 1 - ease(t, 7.3, 7.8), function (g) {
      stage(g, mix(left + 73, leaf[0] - 36 * small1, go), mix(180, leaf[1] + 36 * small1, go) - 26 * Math.sin(Math.PI * go), Math.exp(mix(Math.log(k), Math.log(small1), go)), 1);
      for (i = 0; i < N; i++) bar(g, X[i], H[i], BW, green(i), 1);
      rib(g, 1); stem(g, 1);
    });
  }

  // ---- drop ----
  var box0 = at(WHOLE, 46, 84);
  if (t < c.drop + 1.2) {
    var arrive = ease(t, 7.9, c.arrive), fx = mix(560, box0[0], arrive), fy = mix(392, box0[1], arrive) - 46 * Math.sin(Math.PI * arrive), into = ease(t, c.drop, c.drop + 0.28);
    ring(g, t, c.drop, box0[0], box0[1]);
    fileChip(g, fx, fy, 1 - 0.75 * into, 1 - into);
    pointer(g, fx + 4 + 30 * ease(t, c.drop + 0.3, c.drop + 1.1), fy - 2 + 40 * ease(t, c.drop + 0.3, c.drop + 1.1), 1 - into, 1 - ease(t, c.drop + 0.6, c.drop + 1.1));
  }
  caption(g, t, 7.3, c.drop + 0.35, 'drop');
  caption(g, t, c.loaded + 0.35, c.grown - 0.1, 'opened');

  // ---- listen, compare, choose a range ----
  if (lifted) {
    var play = null, dragged = t >= c.press + 0.12, onA = during(t, c.listen, c.compare + 0.2, 0.2), onB = during(t, c.compare, c.stop + 0.2, 0.2);
    if (t >= c.listen && t < c.compare) play = { row: SPOKEN, from: c.listenFrom, at: c.listenFrom + t - c.listen, on: 1 };
    else if (t >= c.compare && t < c.stop + 0.2) play = { row: ROOM, from: c.compareFrom, at: c.compareFrom + Math.min(t, c.stop) - c.compare, on: 1 - span(t, c.stop, c.stop + 0.2) };
    var any = Math.max(onA, onB), to = R0 + (R1 - R0) * ease(t, c.press + 0.1, c.release - 0.05);
    layer(g, 1 - ease(t, c.sunk, c.sunk + 0.15), function (g) {
      drawRows(g, view, grown, {
        play: play, range: dragged ? [R0, Math.max(R0 + 0.1, to)] : null, chosen: ease(t, c.press + 0.12, c.press + 0.4), labels: Math.min(ease(t, c.press + 0.12, c.press + 0.4), 1 - ease(t, c.sink, c.sink + 0.3)),
        quiet: ROWS.map(function (r, n) { return any - (n === SPOKEN ? onA : n === ROOM ? onB : 0); }),
        panel: ROWS.map(function (r, n) { return n === SPOKEN ? onA : n === ROOM ? onB : 0; })
      });
      fadeEdges(g, 90 * near, 0, 0);
    });
    subtitles(g, t, c.listen, c.compare, c.listenFrom); subtitles(g, t, c.compare, c.stop, c.compareFrom);
    var yR = RY(SPOKEN) + 6, dragX = RT(dragged ? to : R0), p2 = way(t, [
      [0, 500, 385], [c.listen - 0.15, RT(c.listenFrom), RY(SPOKEN) + 5, c.grown - 0.5], [c.compare - 0.15, RT(c.compareFrom), RY(ROOM) + 3, c.compare - 0.95],
      [c.press - 0.2, RT(R0), yR, c.stop + 0.15]]);
    if (t > c.press) p2 = [dragX, yR];
    var gone = ease(t, c.release + 0.3, c.release + 0.6);
    ring(g, t, c.listen, RT(c.listenFrom), RY(SPOKEN) + 5); ring(g, t, c.compare, RT(c.compareFrom), RY(ROOM) + 3); ring(g, t, c.stop, RT(c.compareFrom), RY(ROOM) + 3);
    var held = Math.min(ease(t, c.press - 0.1, c.press), 1 - ease(t, c.release, c.release + 0.15));
    pointer(g, p2[0], p2[1], Math.max(press(t, c.listen), press(t, c.compare), press(t, c.stop), held), ease(t, c.grown - 0.5, c.grown - 0.2) * (1 - gone));
  }
  caption(g, t, c.grown + 0.05, c.compare - 0.1, 'listen');
  caption(g, t, c.compare + 0.2, c.stop + 0.3, 'compare');
  caption(g, t, c.stop + 0.5, c.sink + 0.3, 'range');

  // ---- import ----
  var bt = at(view, 612, 156);
  if (t > c.sunk - 0.6 && t < c.fly + 0.3) {
    var go2 = ease(t, c.sunk - 0.5, c.click - 0.2);
    ring(g, t, c.click, bt[0], bt[1]);
    pointer(g, mix(420, bt[0], go2), mix(380, bt[1], go2), press(t, c.click), ease(t, c.sunk - 0.5, c.sunk - 0.3) * (1 - ease(t, c.click + 0.2, c.click + 0.5)));
  }
  caption(g, t, c.sunk - 0.5, c.settle + 0.2, 'import');
  if (t >= c.fly && t < c.many + 0.6) drawTracks(g, t, 1 - ease(t, c.many, c.many + 0.55));
  if (t >= c.play) subtitles(g, t, c.play, c.many + 0.1, R0);
  caption(g, t, c.settled - 0.3, c.many + 0.1, 'in sync');

  // ---- many channels: the whole list, then without the silent ones ----
  if (t >= c.many) {
    var m = UI.market, ms = m.st, long = t < c.hide, close = ease(t, c.many + 1.3, c.many + 2.4), leave = ease(t, c.end - 0.55, c.end - 0.05);
    ms.showSilent = long; ms.hover = t > c.hide - 0.35 && t < c.hide + 0.8 ? 'silent' : '';
    var last = m.displayRows().length - 8;
    ms.top = long ? Math.round(last * (glide(t, c.many + 1.7, c.many + 3.7) - glide(t, c.many + 3.9, c.many + 4.9))) : 0;
    var o = between(WHOLE, LIST, close), rise = 1 - out(t, c.many + 0.25, c.many + 1.1);
    o.ay += 70 * rise - 10 * leave;
    layer(g, Math.min(ease(t, c.many + 0.25, c.many + 0.8), 1 - leave), function (g) { drawDevice(g, m, o); fadeEdges(g, 16 * close, 110 * close, 0); });
    var hx = at(o, 214, 17), lx2 = at(o, 250, 92), go3 = ease(t, c.many + 1.2, c.many + 1.9), up = ease(t, c.hide - 0.9, c.hide - 0.2);
    ring(g, t, c.hide, hx[0], hx[1]);
    pointer(g, mix(mix(520, lx2[0], go3), hx[0], up), mix(mix(400, lx2[1], go3), hx[1], up), press(t, c.hide), ease(t, c.many + 1.2, c.many + 1.4) * (1 - ease(t, c.hide + 0.7, c.hide + 1.1)));
    caption(g, t, c.many + 0.4, c.hide - 0.6, 'channels');
    caption(g, t, c.hide - 0.45, c.end, 'silent');
  }
}
