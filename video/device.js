// WaveLeaf's real interface, drawn into a video frame. Its own code (WaveLeaf/waveleaf.ui.js) runs in
// a hidden frame, with a stand-in for Max's drawing commands, so the video always shows the interface as it is.
var DEVICE = { w: 664, h: 169, bar: 15 }, PC = null; // PC: the canvas the interface paints on
function makeUi() {
  var f = document.createElement('iframe'); f.style.display = 'none'; document.body.appendChild(f);
  var w = f.contentWindow, pen = [0, 0];
  var mg = {
    init: function () {}, redraw: function () {}, select_font_face: function () {},
    set_source_rgba: function (r, g, b, a) { PC.fillStyle = PC.strokeStyle = rgb([r * 255, g * 255, b * 255], a); },
    rectangle: function (x, y, w, h) { PC.rect(x, y, w, h); },
    rectangle_rounded: function (x, y, w, h, r) { PC.roundRect(x, y, w, h, Math.min(r / 2 + 0.5, h / 2, w / 2)); },
    fill: function () { PC.fill(); PC.beginPath(); }, fill_preserve: function () { PC.fill(); }, stroke: function () { PC.stroke(); PC.beginPath(); },
    set_line_width: function (v) { PC.lineWidth = v; }, set_line_cap: function (v) { PC.lineCap = v; },
    ellipse: function (x, y, w, h) { PC.moveTo(x + w, y + h / 2); PC.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, 7); },
    move_to: function (x, y) { pen = [x, y]; PC.moveTo(x, y); }, line_to: function (x, y) { PC.lineTo(x, y); },
    set_font_size: function (s) { PC.font = s + 'px "Device", "Inter Tight", sans-serif'; },
    show_text: function (t) { PC.fillText(t, pen[0], pen[1]); if (TOUCH && w.SHOWN && w.SHOWN[t]) touch(PC, w.SHOWN[t], t, pen[0], pen[1], 9.5, 1); PC.beginPath(); },
    text_measure: function (t) { return [PC.measureText(t).width, 10]; }
  };
  var none = function () {}, rect = [0, 0, DEVICE.w, DEVICE.h];
  Object.assign(w, {
    mgraphics: mg, box: { rect: rect, getboxattr: function () { return rect; }, setboxattr: none }, max: { getcolor: none }, patcher: { getnamed: function () { return null; } },
    outlet: none, include: none, setcursor: none, post: none, LiveAPI: none, arrayfromargs: function (a) { return Array.from(a); },
    Task: function () { this.schedule = this.repeat = this.cancel = none; }
  });
  function run(file) {
    return new Promise(function (ok, no) {
      var s = w.document.createElement('script'); s.src = new URL('../WaveLeaf/' + file, document.baseURI); s.onload = ok;
      s.onerror = function () { no(new Error('Could not load ' + file)); }; w.document.head.appendChild(s);
    });
  }
  return run('waveleaf.logic.js').then(function () { return run('waveleaf.draw.js'); }).then(function () { return run('waveleaf.ui.js'); }).then(function () { w.wl_ready(); w.st.leaf = w.LEAF_LENGTH; return w; });
}
// 0 to 1 as the device's engine sends it: 0 to 255 on a 48 dB scale
function shown(v) { return v > 0 ? Math.max(0, Math.min(255, Math.round((20 * Math.log10(v) + 48) / 48 * 255))) : 0; }
// Gives the interface a recording, with the names text.json has for it
function inform(w, part, info) {
  info = JSON.parse(JSON.stringify(info)); w.SHOWN = {};
  function named(s) { var n = shownName(part, s); w.SHOWN[n] = w.SHOWN[n] || part + '/' + s; return n; }
  info.fileName = named(info.fileName);
  info.pairs.concat(info.channels).forEach(function (c) { if (WORDS[part] && WORDS[part][c.name] !== undefined) c.name = named(c.name); });
  w.wl_info(encodeURIComponent(JSON.stringify(info)));
}
function fillForest(w) {
  inform(w, 'names', FOREST.info);
  FOREST.peaks.forEach(function (p, i) { w.wl_wave.apply(w, [i + 1, FOREST.max[i]].concat(p.map(shown))); });
  w.wl_waves_done(0);
}
// A made-up recording of a market with 32 channels, 18 of them silent
function fillMarket(w) {
  var names = ['Mix L','Mix R','Boom 1','Boom 2','Lav Ana','Lav Ben','Lav Cleo','Lav Dev','Lav Eve','Plant desk','Plant door','Plant car','Room L','Room R','Amb L','Amb R'];
  var seed = 77, r = function () { return (seed = seed * 16807 % 2147483647) / 2147483647; }, ch, k, list = [];
  for (ch = 1; ch <= 32; ch++) list.push({ index: ch, name: names[ch - 1] || 'Track ' + ch });
  inform(w, '32 channels', { path: '/m', fileName: 'Market S12T05.wav', channelCount: 32, bits: 24, isFloat: 0, sampleRate: 48000, duration: 754, recorder: '', scene: '12', take: '5',
    pairs: [{ left: 1, right: 2, name: 'Mix' }, { left: 13, right: 14, name: 'Room' }, { left: 15, right: 16, name: 'Amb' }], warnings: [], channels: list });
  for (ch = 1; ch <= 32; ch++) {
    var quiet = ch === 11 || ch === 12 || ch > 16, lav = ch > 4 && ch < 10, e = 0.4, on = true, levels = [];
    for (k = 0; k < 96; k++) {
      if (r() < 0.12) on = !on;
      e = Math.max(0.1, Math.min(0.9, e + (r() - 0.5) * 0.4));
      levels.push(quiet ? 0 : Math.round(255 * (lav ? (on ? e : 0.06 + 0.05 * r()) : 0.25 + e * 0.5)));
    }
    w.wl_wave.apply(w, [ch, quiet ? 0 : 0.12 + 0.5 * r()].concat(levels));
  }
  w.wl_waves_done(0);
}
var UI = {}; // the interface without a recording, with the forest and with the market
// Puts the names of text.json into both recordings; the preview page calls it again when one changes
function showNames() {
  ROWS.forEach(function (r) { r.name = shownName('names', r.key); });
  fillForest(UI.forest); fillMarket(UI.market);
}
function loadDevices() {
  return Promise.all([makeUi(), makeUi(), makeUi()]).then(function (w) {
    UI.empty = w[0]; UI.forest = w[1]; UI.market = w[2];
    PC = document.createElement('canvas').getContext('2d');
    showNames();
  });
}
// A view o puts the device's point (cx, cy) at (ax, ay) in the frame, s times as large.
function at(o, x, y) { return [o.ax + (x - o.cx) * o.s, o.ay + (y - o.cy) * o.s]; }
function between(a, b, v) { return { cx: mix(a.cx, b.cx, v), cy: mix(a.cy, b.cy, v), ax: mix(a.ax, b.ax, v), ay: mix(a.ay, b.ay, v), s: mix(a.s, b.s, v) }; }
function drawDevice(g, w, o) {
  g.save(); g.translate(o.ax - o.cx * o.s, o.ay - o.cy * o.s); g.scale(o.s, o.s);
  var px = g.getTransform().a; // shadows are measured in real pixels
  g.save(); g.shadowColor = 'rgba(0,0,0,.45)'; g.shadowBlur = 14 * px; g.shadowOffsetY = 6 * px; g.fillStyle = '#363636';
  g.beginPath(); g.roundRect(0, -DEVICE.bar, DEVICE.w, DEVICE.h + DEVICE.bar, 4); g.fill(); g.restore();
  g.beginPath(); g.roundRect(0, -DEVICE.bar, DEVICE.w, DEVICE.h + DEVICE.bar, 4); g.clip();
  // Live's title bar
  g.fillStyle = '#7f9a86'; g.fillRect(0, -DEVICE.bar, DEVICE.w, DEVICE.bar);
  g.fillStyle = '#ffad56'; g.beginPath(); g.arc(10, -7.5, 4.6, 0, 7); g.fill(); g.strokeStyle = '#1b1d1c'; g.lineWidth = 1; g.stroke();
  g.fillStyle = '#121413'; g.font = '9.5px "Device", "Inter Tight", sans-serif'; g.fillText('WaveLeaf', 20, -4.2);
  PC = g; g.beginPath(); w.paint(); g.restore();
}
