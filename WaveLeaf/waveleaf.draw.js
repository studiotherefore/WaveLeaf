// WaveLeaf: what the device and its window draw with (jsui, ES5). Both load this with
// include(). They have an st.hover: the id of the part under the pointer.
mgraphics.init();
mgraphics.relative_coords = 0;
mgraphics.autofill = 0;

var onto = mgraphics; // what is drawn on: the window sometimes draws a picture first
var hits = [];        // the parts that can be clicked, in the order they were drawn
var FONT = 'Ableton Sans Medium';
var FONT_SIZE = 9.5;

// Colours. Everything except the green used for audio is read from Live's theme each
// time the device draws, so it follows the user's theme and future Live versions.
// The values here are fallbacks (Live 12's default dark theme) for older Max versions.
var C = {
  surface: [0.212, 0.212, 0.212, 1],   // device background
  ctlBg: [0.118, 0.118, 0.118, 1],     // button face
  ctlFg: [0.71, 0.71, 0.71, 1],        // button text, text on the surface
  ctlFrame: [0.067, 0.067, 0.067, 1],  // button outline
  ctlOn: [1.0, 0.678, 0.337, 1],       // switched-on button
  ctlOnFg: [0.027, 0.027, 0.027, 1],   // text on a switched-on button
  ctlOff: [0.459, 0.459, 0.459, 1],    // disabled text
  panel: [0.094, 0.094, 0.094, 1],     // display panel
  text: [0.71, 0.71, 0.71, 1],         // text on a display panel
  dim: [0.525, 0.525, 0.525, 1],       // secondary text on a display panel
  faint: [0.31, 0.31, 0.31, 1],        // disabled marks on a display panel
  accent: [1.0, 0.678, 0.337, 1],      // lit marks on a display panel
  bad: [0.906, 0.412, 0.259, 1],
  wave: [0.56, 0.74, 0.6, 1],          // audio: WaveLeaf's own green, not themed
  played: [0.96, 0.98, 0.96, 1]        // already heard: white, or the text colour on a light theme
};
var WHITE = C.played;
C.waveOff = C.faint;

function themeColor(id, fallback) {
  try {
    var c = max.getcolor(id);
    if (c && c.length >= 3 && typeof c[0] === 'number') return [c[0], c[1], c[2], c.length > 3 ? c[3] : 1];
  } catch (e) {}
  return fallback;
}

function mix(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, 1];
}

function loadTheme() {
  C.surface = themeColor('live_surface_bg', C.surface);
  C.ctlBg = themeColor('live_control_bg', C.ctlBg);
  C.ctlFg = themeColor('live_control_fg', C.ctlFg);
  C.ctlFrame = themeColor('live_contrast_frame', C.ctlFrame);
  C.ctlOn = themeColor('live_control_selection', C.ctlOn);
  C.ctlOnFg = themeColor('live_control_fg_on', C.ctlOnFg);
  C.ctlOff = themeColor('live_control_zombie', C.ctlOff);
  C.panel = themeColor('live_lcd_bg', C.panel);
  C.text = themeColor('live_lcd_title', C.text);
  C.accent = themeColor('live_lcd_control_fg', C.accent);
  C.bad = themeColor('live_alert', C.bad);
  // secondary and disabled text are steps between the panel and its title colour, so the
  // three levels stay distinct in every theme
  C.dim = mix(C.panel, C.text, 0.6);
  C.faint = mix(C.panel, C.text, 0.34);
  C.waveOff = C.faint;
  // white marks what has been heard; on a light theme it would vanish
  C.light = C.panel[0] + C.panel[1] + C.panel[2] > 1.5;
  C.played = C.light ? C.text : WHITE;
}


function color(c, alpha) {
  onto.set_source_rgba(c[0], c[1], c[2], alpha === undefined ? c[3] : alpha);
}

function fit(text, maxWidth) {
  text = String(text);
  if (onto.text_measure(text)[0] <= maxWidth) return text;
  while (text.length > 1 && onto.text_measure(text + '...')[0] > maxWidth) text = text.substring(0, text.length - 1);
  return text + '...';
}

function label(text, x, y, c, maxWidth) {
  color(c);
  onto.move_to(x, y);
  onto.show_text(maxWidth ? fit(text, maxWidth) : String(text));
}

function labelRight(text, rightX, y, c) {
  label(text, rightX - onto.text_measure(String(text))[0], y, c);
}

function hit(id, x, y, w, h, fn) {
  hits.push({ id: id, x: x, y: y, w: w, h: h, fn: fn });
  return st.hover === id;
}

// A Live-style text button: framed, lightly rounded, neutral unless switched on.
// kind: 'plain' | 'on' (the selected one of a pair)
function button(id, text, x, y, w, h, fn, kind, enabled) {
  var live = enabled !== false;
  if (live) hit(id, x, y, w, h, fn);
  var g = onto;
  color(kind === 'on' ? C.ctlOn : C.ctlBg);
  g.rectangle_rounded(x + 0.5, y + 0.5, w - 1, h - 1, 2, 2);
  g.fill_preserve();
  color(C.ctlFrame);
  g.set_line_width(1);
  g.stroke();
  var tw = g.text_measure(text)[0];
  label(text, x + (w - tw) / 2, y + h / 2 + 3.5, !live ? C.ctlOff : (kind === 'on' ? C.ctlOnFg : C.ctlFg));
}

// A Live-style toggle: a small square, filled when on.
function checkbox(x, y, on) {
  var g = onto;
  if (on) {
    color(C.accent);
    g.rectangle_rounded(x, y + 0.5, 9, 9, 1.5, 1.5);
    g.fill();
  } else {
    color(C.dim);
    g.set_line_width(1);
    g.rectangle_rounded(x + 0.5, y + 1, 8, 8, 1.5, 1.5);
    g.stroke();
  }
}

// Mono and stereo marks: one small ring, or two interlocking rings.
function modeIcon(x, y, stereo, c) {
  var g = onto;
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

// The frame around what is being typed. The text box covers its inside.
function drawField(x, y, w, h, inside) {
  color(mix(inside, C.text, 0.45));
  onto.rectangle(x, y, w, h);
  onto.fill();
  color(inside);
  onto.rectangle(x + 1, y + 1, w - 2, h - 2);
  onto.fill();
}
