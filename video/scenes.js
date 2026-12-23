// The scenes of the WaveLeaf video. Each draws one moment t (seconds) into a 640 x 360 frame,
// so any size and frame rate can be rendered from the same code: node tools/render-video.js
// ---- the icon's own geometry (tools/build-icon.js) ----
var N = 11, AXIS = 540, HALF = 196, BW = 31, PITCH = AXIS / N, DEG = Math.PI / 180, TILT = -45 * DEG;
var WOB = [0.04,-0.06,0.05,-0.04,0.07,-0.07,0.05,-0.05,0.06,-0.04,0], X = [], H = [];
for (var i = 0; i < N; i++) {
  var u = (i + 0.5) / N;
  X.push(-AXIS / 2 + u * AXIS);
  H.push(Math.max(BW / 2, HALF * Math.pow(Math.sin(Math.PI * Math.pow(u, 0.72)), 0.9) * (1 + WOB[i])));
}
var LOW = [95,174,110], HIGH = [195,232,141], GREY = [98,106,101], WHITE = [240,244,240], SOFT = [176,185,179], ORANGE = '#f5b05e';
function clamp(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
function span(t, a, b) { return clamp((t - a) / (b - a)); }
function ease(t, a, b) { var v = span(t, a, b); return v * v * v * (v * (6 * v - 15) + 10); }
function out(t, a, b) { return 1 - Math.pow(1 - span(t, a, b), 3); }
function mix(a, b, v) { return a + (b - a) * v; }
function mixc(a, b, v) { return [mix(a[0],b[0],v), mix(a[1],b[1],v), mix(a[2],b[2],v)]; }
function rgb(c, a) { return 'rgba(' + c.map(Math.round).join() + ',' + (a === undefined ? 1 : a) + ')'; }
function green(i) { return mixc(LOW, HIGH, (i + 0.5) / N); }
function level(s, from) { from = from || LEVELS; var p = Math.max(0, s * 20) % (from.length - 1), k = Math.floor(p); return mix(from[k], from[k + 1], p - k); }
function bar(g, x, h, w, c, a) {
  if (h <= 0 || w <= 0 || a <= 0) return;
  h = Math.max(h, w / 2); g.fillStyle = rgb(c, a);
  g.beginPath(); g.roundRect(x - w / 2, -h, w, h * 2, w / 2); g.fill();
}
function line(g, x1, x2, w, s) { g.strokeStyle = s; g.lineWidth = w; g.lineCap = 'round'; g.beginPath(); g.moveTo(x1, 0); g.lineTo(x2, 0); g.stroke(); }
function rib(g, p) { if (p <= 0) return; g.save(); g.globalCompositeOperation = 'destination-out'; line(g, -276, 174, 13 * p, '#000'); g.restore(); }
function stem(g, p) { if (p > 0) line(g, -304 - 58 * p, -304, 22 * Math.min(1, p * 3), rgb(LOW)); }
// the leaf's visual middle at cx, cy
function stage(g, cx, cy, s, turn) { var o = 36 * s * turn; g.translate(cx + o, cy - o); g.scale(s, s); g.rotate(TILT * turn); }

// ---- the name, drawn with the same round-ended strokes as the veins (centre lines; capital 72 high) ----
var DRAWN = { cap: 72, pen: 12.5, w: 0, g: [] };
[['M0 -66L18 0L36 -50L54 0L72 -66', 72, 10], // W
 ['M42 -22A21 22 0 1 0 0 -22A21 22 0 1 0 42 -22M42 -44V0', 42, 16], // a
 ['M0 -44L18.5 0L37 -44', 37, 13], // v
 ['M1 -22H41A20 22 0 1 0 35 -6.2', 41, 20], // e
 ['M0 -66V0H33', 33, 15], // L
 ['M1 -22H41A20 22 0 1 0 35 -6.2', 41, 17], // e
 ['M42 -22A21 22 0 1 0 0 -22A21 22 0 1 0 42 -22M42 -44V0', 42, 17], // a
 ['M29 -65.5C15 -68 11 -61 11 -50V0M0 -44H26', 29, 0] // f
].forEach(function (l) {
  var e = document.createElementNS('http://www.w3.org/2000/svg', 'path'); e.setAttribute('d', l[0]);
  DRAWN.g.push({ x: DRAWN.w, d: l[0], len: e.getTotalLength() }); DRAWN.w += l[1] + l[2];
});
DRAWN.g.forEach(function (q) { q.p = new Path2D(q.d); });
var CAP = 46; // height of the capitals in the opening
function nameWidth(k) { return DRAWN.w * CAP * k / DRAWN.cap; }
// The name writes itself, stroke by stroke, starting at the time at
function name(g, x, y, k, t, at) {
  var s = CAP * k / DRAWN.cap;
  g.save(); g.translate(x, y); g.scale(s, s);
  g.strokeStyle = rgb(WHITE); g.lineWidth = DRAWN.pen; g.lineCap = g.lineJoin = 'round';
  DRAWN.g.forEach(function (q, i) {
    var v = ease(t, at + i * 0.09, at + i * 0.09 + 0.55);
    if (v <= 0) return;
    g.save(); g.translate(q.x, 0);
    if (v < 1) g.setLineDash([q.len * v, q.len * 3]);
    g.stroke(q.p); g.restore();
  });
  g.restore();
}
// The words on the screen, from text.json (loaded by index.html)
var WORDS = null;
function words(part, key) {
  var s = WORDS[part] && WORDS[part][key];
  if (typeof s !== 'string') throw new Error('text.json has no "' + key + '" under "' + part + '".');
  return s.replace(/'/g, '\u2019').replace(/\.\.\./g, '\u2026');
}
// The name shown for one of the recording's own names; the own name if text.json has none
function shownName(part, s) { return (WORDS && WORDS[part] && WORDS[part][s]) || s; }
// The preview page asks where each text is: it sets TOUCH to a list, and every text drawn is added to it.
var TOUCH = null;
function touch(g, id, s, x, y, size, a) { // x: the left edge, y: the baseline, in the units of g and with its font set
  if (!TOUCH || a <= 0.05) return;
  var m = g.getTransform(), k = 640 / g.canvas.width;
  TOUCH.push({ id: id, x: (m.a * x + m.e) * k, y: (m.d * (y - size * 0.95) + m.f) * k, w: g.measureText(s).width * m.a * k, h: size * 1.3 * m.d * k, a: a });
}
// A centred line, smaller if it would not fit. id: its name for the preview page
function centred(g, s, y, size, c, a, id) {
  g.font = '500 ' + size + 'px "Inter Tight", sans-serif';
  var w = g.measureText(s).width;
  if (w > 592) g.font = '500 ' + size * 592 / w + 'px "Inter Tight", sans-serif';
  touch(g, id, s, 320 - Math.min(w, 592) / 2, y, size, a);
  g.textAlign = 'center'; g.fillStyle = rgb(c, a); g.fillText(s, 320, y); g.textAlign = 'left';
}
function small(g, key, size, y, c, t, at) {
  var v = out(t, at, at + 0.7);
  if (v <= 0) return;
  g.save(); g.translate(size * 0.005, 0); g.letterSpacing = size * 0.01 + 'px';
  centred(g, words('end card', key), y + (1 - v) * 5, size, c, v, 'end card/' + key); g.restore();
}

function opening(g, t) {
  var S = 0.36, E = 0.29, gap = 24, leafW = 146, w = leafW + gap + nameWidth(1), left = 320 - w / 2;
  var go = ease(t, 2.3, 3.4), turn = ease(t, 2.45, 3.65), side = ease(t, 3.2, 4.15);
  g.save();
  stage(g, mix(320, left + leafW / 2, side), 180, mix(mix(0.27, S, go), E, side), turn);
  var L = -AXIS / 2, drag = mix(L, -L, ease(t, 0.65, 1.85)), on = span(t, 0.5, 0.6), away = ease(t, 2.15, 2.8);
  if (on > 0 && away < 1) { g.fillStyle = 'rgba(255,255,255,' + 0.06 * on * (1 - away) + ')'; g.fillRect(L, -330, drag - L, 660); }
  for (var k = -21; k < 32; k++) {
    var x = L + (k + 0.5) * PITCH, inside = k >= 0 && k < N, lv = 14 + 250 * Math.pow(level(3 + k * 0.15), 1.3);
    var rise = out(t, 0.012 * Math.abs(k - 5), 0.012 * Math.abs(k - 5) + 0.4);
    if (inside) bar(g, x, mix(lv * rise, H[k], ease(t, 2.35 + k * 0.025, 3.25 + k * 0.025)), BW, mixc(GREY, green(k), on * out(drag, x - 20, x + 20)), rise);
    else bar(g, x, lv * rise * (1 - away), BW * (1 - away), GREY, rise * (1 - away));
  }
  rib(g, ease(t, 3.0, 3.6)); stem(g, out(t, 3.35, 3.85));
  if (on > 0 && away < 1) {
    g.globalAlpha = on * (1 - away); g.fillStyle = ORANGE;
    g.fillRect(L - 4, -330, 8, 660); g.fillRect(drag - 4, -330, 8, 660);
    g.translate(drag, 130); g.scale(4, 4);
    g.beginPath(); [[0,0],[0,17],[4,13.4],[6.6,19.4],[9.4,18.2],[6.8,12.4],[12,12]].forEach(function (p, i) { g[i ? 'lineTo' : 'moveTo'](p[0], p[1]); });
    g.closePath(); g.fillStyle = '#fff'; g.fill(); g.strokeStyle = '#1a1c1b'; g.lineWidth = 1.2; g.stroke();
  }
  g.restore();
  name(g, left + leafW + gap, 180 + CAP / 2, 1, t, 3.95);
}
// How the bars of the leaf move on the end card, 20 values a second, 0 to 1. Once the loudness of a spoken line,
// kept because the owner took the line out and wanted the movement to stay.
var LEAF_MOVES = [
  0.43, 0.43, 0.45, 0.4, 0.42, 0.41, 0.42, 0.41, 0.43, 0.42, 0.41, 0.37, 0.38, 0.41, 0.37, 0.37, 0.39, 0.37, 0.38, 0.4,
  0.37, 0.36, 0.36, 0.38, 0.36, 0.37, 0.34, 0.35, 0.35, 0.35, 0.35, 0.35, 0.33, 0.32, 0.35, 0.35, 0.35, 0.36, 0.35, 0.35,
  0.35, 0.34, 0.33, 0.34, 0.34, 0.34, 0.33, 0.32, 0.34, 0.35, 0.32, 0.31, 0.33, 0.33, 0.35, 0.34, 0.32, 0.33, 0.33, 0.32,
  0.33, 0.33, 0.32, 0.34, 0.33, 0.32, 0.38, 0.7, 1, 1, 1, 0.88, 0.81, 0.86, 1, 0.96, 0.73, 1, 1, 0.7,
  0.96, 0.89, 0.75, 0.57, 0.66, 1, 0.9, 0.78, 0.87, 0.56, 0.45, 0.58, 0.46, 0.4, 0.35, 0.28, 0.31, 0.29, 0.27, 0.27,
  0.27, 0.29, 0.26, 0.28, 0.29, 0.28, 0.26, 0.27, 0.29, 0.28, 0.28, 0.28, 0.28, 0.27, 0.27, 0.37, 0.28, 0.3, 0.46, 0.36,
  0.47, 0.32, 0.29, 0.58, 0.47, 0.36, 0.33, 0.3, 0.27, 0.26
];
function ending(g, t) {
  var rest = ease(t, 4.3, 5.7); // the leaf comes to rest as the icon
  g.save();
  stage(g, 320, 97, 0.27, 1);
  g.rotate(Math.sin(t * 1.3) * 1.8 * DEG * (1 - rest));
  for (var i = 0; i < N; i++) {
    var a = 0.05 + Math.abs(i - 4) * 0.05, l = level(0.25 + t - Math.abs(i - 4) * 0.05, LEAF_MOVES);
    var open = out(t, a, a + 0.6);
    bar(g, X[i], H[i] * mix(0.5 + 0.58 * l, 1, rest) * open, BW * Math.min(1, open * 2), mixc(mixc(green(i), [40,60,46], 0.22 * (1 - rest)), green(i), l), Math.min(1, open * 2));
  }
  rib(g, ease(t, 0.3, 0.9)); stem(g, out(t, 0.4, 0.9));
  g.restore();
  name(g, 320 - nameWidth(0.92) / 2, 230, 0.92, t, 0.5);
  small(g, 'tagline', 16.5, 264, SOFT, t, 1.0);
  small(g, 'address', 14.5, 308, HIGH, t, 1.5);
  small(g, 'price', 13, 329, SOFT, t, 1.7);
}

// The whole video; features() (features.js) draws everything between the opening and the end card.
function whole(g, t) {
  if (t < 6) opening(g, t);
  else if (t < CUT.end) features(g, t);
  else ending(g, t - CUT.end);
}

var SCENES = {
  waveleaf: { len: CUT.length, draw: whole, sound: 'soundtrack.wav' },
  opening: { len: 6, draw: opening },
  'end-card': { len: 6, draw: ending }
};
