'use strict';
// HTML for the modal dialogs Live shows on behalf of the extension.

const STYLE = `
  *, *::before, *::after { box-sizing: border-box; }
  * { margin: 0; }
  :root {
    --bg: hsl(0, 0%, 21%); --panel: hsl(0, 0%, 16%); --input: hsl(0, 0%, 11%); --hover: hsl(0, 0%, 19%);
    --text: hsl(0, 0%, 84%); --dim: hsl(0, 0%, 54%); --faint: hsl(0, 0%, 38%); --border: hsl(0, 0%, 9%);
    --accent: hsl(36, 100%, 60%); --accent-dim: hsl(34, 52%, 41%); --wave: hsl(133, 26%, 62%); --wave-off: hsl(120, 3%, 33%);
    --bad: hsl(5, 100%, 70%);
  }
  html, body { height: 100%; }
  body {
    background: var(--bg); color: var(--text);
    font-family: "AbletonSansSmall", "Ableton Sans Medium", -apple-system, "Segoe UI", sans-serif; font-size: 12px;
    -webkit-font-smoothing: antialiased; user-select: none; -webkit-user-select: none; cursor: default;
    display: flex; flex-direction: column; padding: 14px; gap: 10px;
  }
  .head { display: flex; align-items: baseline; gap: 12px; }
  h1 { font-size: 13px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; }
  .leaf { vertical-align: -5px; margin-right: 6px; }
  .sub { color: var(--dim); white-space: pre; }
  .warn { color: var(--bad); }
  .list { flex: 1; overflow-y: auto; background: var(--panel); border-radius: 6px; padding: 5px 0; }
  .row { display: flex; align-items: center; gap: 10px; padding: 0 10px 0 12px; height: 28px; }
  .row:hover { background: var(--hover); }
  .row.off .num, .row.off .peak { color: var(--faint); }
  .row.off input[type=text] { color: var(--dim); }
  .row.right { height: 24px; }
  .row.right .label { color: var(--faint); width: 190px; flex: none; padding-left: 7px; }
  .bracket { width: 14px; height: 24px; flex: none; position: relative; }
  .bracket::after { content: ""; position: absolute; left: 6px; top: -4px; width: 7px; height: 16px;
    border-left: 2px solid var(--accent-dim); border-bottom: 2px solid var(--accent-dim); }
  .row.off .bracket::after { border-color: var(--faint); }
  .num { width: 30px; flex: none; color: var(--dim); text-align: right; font-variant-numeric: tabular-nums; }
  input[type=checkbox] {
    appearance: none; -webkit-appearance: none; width: 14px; height: 14px; margin: 0; flex: none; cursor: pointer;
    border: 1px solid var(--faint); border-radius: 4px; background: transparent; position: relative;
  }
  input[type=checkbox]:hover { border-color: var(--dim); }
  input[type=checkbox]:checked { background: var(--accent); border-color: var(--accent); }
  input[type=checkbox]:checked::after {
    content: ""; position: absolute; left: 4px; top: 1px; width: 4px; height: 8px;
    border: solid hsl(0, 0%, 7%); border-width: 0 2px 2px 0; transform: rotate(40deg);
  }
  input[type=text] {
    width: 190px; flex: none; font: inherit; color: var(--text); background: transparent;
    border: 1px solid transparent; border-radius: 3px; padding: 3px 6px; outline: none;
    user-select: text; -webkit-user-select: text; cursor: text;
  }
  input[type=text]:hover { border-color: var(--faint); }
  input[type=text]:focus { border-color: var(--accent); background: var(--input); }
  canvas { flex: 1; min-width: 40px; height: 18px; cursor: pointer; }
  .wv2 { flex: 1; min-width: 40px; display: flex; flex-direction: column; gap: 2px; cursor: pointer; }
  .wv2 canvas { flex: none; width: 100%; height: 8px; }
  button.mode { width: 28px; height: 20px; flex: none; padding: 0; background: transparent; color: var(--dim);
    display: flex; align-items: center; justify-content: center; }
  button.mode:hover { background: hsl(0, 0%, 30%); color: var(--text); }
  button.mode.on { color: var(--accent); }
  button.mode.fixed { color: var(--faint); pointer-events: none; }
  .peak { width: 58px; flex: none; text-align: right; color: var(--dim); font-variant-numeric: tabular-nums; }
  button {
    font: inherit; background: hsl(0, 0%, 27%); color: var(--text); border: 0;
    height: 22px; padding: 0 12px; border-radius: 5px; cursor: pointer; white-space: nowrap;
  }
  button:hover { background: hsl(0, 0%, 33%); }
  button.primary { background: var(--accent); color: hsl(0, 0%, 7%); font-weight: 600; min-width: 124px; }
  button.primary:hover { background: var(--accent); filter: brightness(1.07); }
  button.primary:disabled { background: hsl(0, 0%, 27%); color: var(--faint); cursor: default; filter: none; }
  button.link { width: 58px; flex: none; padding: 0; height: 20px; background: transparent; color: var(--faint); }
  .row:hover button.link { color: var(--dim); }
  button.link:hover { background: hsl(0, 0%, 30%); color: var(--text) !important; }
  button.link.on { color: hsl(38, 100%, 90%) !important; background: var(--accent-dim); }
  button.link.none { visibility: hidden; }
  .bar { display: flex; gap: 6px; align-items: center; }
  .note { flex: 1; color: var(--dim); padding: 0 8px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  p { line-height: 1.5; }
`;

const BRIDGE = `
  function send(text) {
    var msg = { method: "close_and_send", params: [text] };
    if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.live) window.webkit.messageHandlers.live.postMessage(msg);
    else if (window.chrome && window.chrome.webview) window.chrome.webview.postMessage(msg);
    else if (window.__wlTestSend) window.__wlTestSend(text);
  }
`;

// The WaveLeaf mark, as in the app icon: waveform bars tracing a leaf, with a midrib and stem.
function leafSvg(size, bars) {
  const axis = 540;
  const half = 196;
  const bw = (axis / bars) * 0.62;
  let rects = '';
  for (let i = 0; i < bars; i++) {
    const t = (i + 0.5) / bars;
    const h = Math.max(bw / 2, half * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.72)), 0.9));
    const x = -axis / 2 + t * axis;
    rects += '<rect x="' + (x - bw / 2).toFixed(1) + '" y="' + (-h).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + (h * 2).toFixed(1) + '" rx="' + (bw / 2).toFixed(1) + '"/>';
  }
  return '<svg class="leaf" viewBox="0 0 640 640" width="' + size + '" height="' + size + '" aria-hidden="true">' +
    '<g transform="translate(330 310) rotate(-45)"><g fill="hsl(133, 30%, 60%)">' + rects + '</g>' +
    '<path d="M-274 0H160" stroke="hsl(0, 0%, 21%)" stroke-width="22" stroke-linecap="round"/>' +
    '<path d="M-362 0H-310" stroke="hsl(133, 30%, 60%)" stroke-width="30" stroke-linecap="round"/></g></svg>';
}
const LEAF = leafSvg(20, 6);

const SILENT = 0.0001; // -80 dBFS
const SCALE_DB = 48;

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function page(title, body, script) {
  return '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><title>' + esc(title) + '</title><style>' + STYLE + '</style></head><body>' +
    body + '<script>' + BRIDGE + script + '</script></body></html>';
}

function formatDuration(s) {
  const m = Math.floor(s / 60);
  const r = Math.floor(s - m * 60);
  return m + ':' + String(r).padStart(2, '0');
}

// The channel chooser. `levels` is the engine's overview() result, or null.
// Sends back JSON { channels, pairs, names } or "CANCEL".
function chooserHtml(info, levels) {
  const f = info.format;
  const data = {
    channels: info.channels.map((c, i) => {
      const out = { index: c.index, name: c.name };
      if (levels && levels.peaks[i]) {
        out.peak = levels.max[i];
        out.silent = levels.max[i] < SILENT;
        out.levels = Array.from(levels.peaks[i], (v) => (v > 0 ? Math.max(0, Math.min(255, Math.round(((20 * Math.log10(v) + SCALE_DB) / SCALE_DB) * 255))) : 0));
      }
      return out;
    }),
    pairs: info.suggestedPairs,
  };
  const meta = [f.channels + ' ch', f.bitsPerSample + '-bit' + (f.isFloat ? ' float' : ''), f.sampleRate / 1000 + ' kHz', formatDuration(info.duration)];
  if (info.recorder) meta.push(info.recorder);
  if (info.ixml && (info.ixml.scene || info.ixml.take)) meta.push('Sc ' + (info.ixml.scene || '-') + ' Tk ' + (info.ixml.take || '-'));
  const warnings = info.warnings.map((w) => '<p class="warn">' + esc(w) + '</p>').join('');
  const body =
    '<div class="head"><h1>' + LEAF + esc(info.fileName) + '</h1><span class="sub">' + esc(meta.join('   ')) + '</span></div>' + warnings +
    '<div class="list" id="list"></div>' +
    '<div class="bar"><button id="all">All</button><button id="none">None</button>' +
    '<span class="note" id="note"></span><button id="cancel">Cancel</button><button id="go" class="primary">Import</button></div>';
  const script = `
  var DATA = ${JSON.stringify(data).replace(/</g, '\\u003c')};
  var HINT = "Click a name to rename. Click a ring to join two channels as stereo.";
  var RING = 'fill="none" stroke="currentColor" stroke-width="1.6"';
  var MONO = '<svg viewBox="0 0 24 16" width="24" height="16" aria-hidden="true"><circle cx="12" cy="8" r="3.4" ' + RING + '/></svg>';
  var STEREO = '<svg viewBox="0 0 24 16" width="24" height="16" aria-hidden="true"><circle cx="9" cy="8" r="5" ' + RING + '/><circle cx="15" cy="8" r="5" ' + RING + '/></svg>';
  var n = DATA.channels.length;
  var sel = [], names = {}, pair = {}; // pair[left] = right
  var silent = 0, i;
  for (i = 0; i < n; i++) { sel.push(!DATA.channels[i].silent); if (DATA.channels[i].silent) silent++; }
  if (silent === n) { for (i = 0; i < n; i++) sel[i] = true; silent = 0; }
  DATA.pairs.forEach(function (p) {
    pair[p.left] = p.right; names[p.left] = p.name;
    sel[p.left - 1] = sel[p.right - 1] = sel[p.left - 1] || sel[p.right - 1];
  });
  var note = silent ? silent + (silent === 1 ? " silent channel unticked." : " silent channels unticked.") : HINT;
  var css = getComputedStyle(document.documentElement);
  var WAVE = css.getPropertyValue("--wave"), WAVE_OFF = css.getPropertyValue("--wave-off");

  function rightOf(ch) { for (var k in pair) if (pair[k] === ch) return Number(k); return 0; }
  function defaultName(ch) {
    var a = DATA.channels[ch - 1].name;
    return pair[ch] ? a + " + " + DATA.channels[pair[ch] - 1].name : a;
  }
  function plan() {
    var out = { channels: [], pairs: [], names: {} };
    for (var ch = 1; ch <= n; ch++) {
      if (rightOf(ch) || !sel[ch - 1]) continue;
      out.channels.push(ch);
      out.names[ch] = (names[ch] || "").trim() || defaultName(ch);
      if (pair[ch]) { out.channels.push(pair[ch]); out.pairs.push({ left: ch, right: pair[ch] }); }
    }
    return out;
  }
  function peakText(c) {
    if (c.peak === undefined) return "";
    if (c.silent) return "silent";
    return (20 * Math.log10(c.peak)).toFixed(1) + " dB";
  }
  function drawWave(canvas, c, on) {
    var w = canvas.clientWidth, h = canvas.clientHeight, r = window.devicePixelRatio || 1;
    if (!w) return;
    canvas.width = w * r; canvas.height = h * r;
    var g = canvas.getContext("2d");
    g.scale(r, r);
    g.fillStyle = on ? WAVE : WAVE_OFF;
    if (!c.levels) { g.globalAlpha = 0.5; g.fillRect(0, h / 2 - 0.5, w, 1); return; }
    var bw = w / c.levels.length;
    for (var b = 0; b < c.levels.length; b++) {
      var a = Math.max(0.5, (c.levels[b] / 255) * (h / 2));
      g.fillRect(b * bw, h / 2 - a, Math.max(1, bw - 0.7), a * 2);
    }
  }
  function refresh() {
    var count = Object.keys(plan().names).length;
    var go = document.getElementById("go");
    go.textContent = count ? "Import " + count + (count === 1 ? " track" : " tracks") : "Import";
    go.disabled = count === 0;
    document.getElementById("note").textContent = note;
    var rows = document.querySelectorAll(".row");
    for (var i = 0; i < rows.length; i++) {
      var on = sel[Number(rows[i].dataset.ch) - 1];
      rows[i].classList.toggle("off", !on);
      var cs = rows[i].querySelectorAll("canvas");
      for (var k = 0; k < cs.length; k++) drawWave(cs[k], DATA.channels[Number(cs[k].dataset.ch) - 1], on);
    }
  }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
  function toggle(ch) { sel[ch - 1] = !sel[ch - 1]; note = HINT; render(); }
  function wave(ch) { var c = el("canvas"); c.dataset.ch = ch; return c; }
  function pairPeak(ch) {
    var a = DATA.channels[ch - 1], b = DATA.channels[pair[ch] - 1];
    if (a.peak === undefined || b.peak === undefined) return "";
    return peakText({ peak: Math.max(a.peak, b.peak), silent: a.silent && b.silent });
  }
  function render() {
    var list = document.getElementById("list");
    var top = list.scrollTop;
    list.textContent = "";
    for (var ch = 1; ch <= n; ch++) (function (ch) {
      if (rightOf(ch)) return; // shown inside its pair's row
      var c = DATA.channels[ch - 1];
      var paired = !!pair[ch];
      var row = el("div", "row");
      row.dataset.ch = ch;

      var canPair = paired || (ch < n && !pair[ch + 1]);
      var mode = el("button", "mode" + (paired ? " on" : "") + (canPair ? "" : " fixed"));
      mode.innerHTML = paired ? STEREO : MONO;
      mode.title = paired ? "Split back into two mono tracks" : "Join with channel " + (ch + 1) + " as one stereo track";
      mode.setAttribute("aria-label", mode.title);
      mode.onclick = function () {
        if (pair[ch]) { delete pair[ch]; delete names[ch]; }
        else { pair[ch] = ch + 1; sel[ch] = sel[ch - 1]; delete names[ch]; delete names[ch + 1]; }
        note = HINT;
        render();
      };

      var box = el("input"); box.type = "checkbox"; box.checked = sel[ch - 1];
      box.onchange = function () { toggle(ch); };
      var name = el("input"); name.type = "text"; name.spellcheck = false;
      name.value = names[ch] || defaultName(ch);
      name.oninput = function () { names[ch] = name.value; };
      name.onkeydown = function (e) { if (e.key === "Enter") { e.stopPropagation(); name.blur(); } };

      var waves;
      if (paired) { waves = el("div", "wv2"); waves.appendChild(wave(ch)); waves.appendChild(wave(pair[ch])); }
      else waves = wave(ch);
      waves.onclick = function () { toggle(ch); };

      row.appendChild(mode); row.appendChild(box);
      row.appendChild(el("span", "num", paired ? ch + "\u00b7" + pair[ch] : ch));
      row.appendChild(name); row.appendChild(waves);
      row.appendChild(el("span", "peak", paired ? pairPeak(ch) : peakText(c)));
      list.appendChild(row);
    })(ch);
    list.scrollTop = top;
    refresh();
  }
  function setAll(on) { for (var i = 0; i < n; i++) sel[i] = on; note = HINT; render(); }
  document.getElementById("all").onclick = function () { setAll(true); };
  document.getElementById("none").onclick = function () { setAll(false); };
  document.getElementById("cancel").onclick = function () { send("CANCEL"); };
  document.getElementById("go").onclick = function () { send(JSON.stringify(plan())); };
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") send("CANCEL");
    else if (e.key === "Enter" && !document.getElementById("go").disabled) send(JSON.stringify(plan()));
  });
  window.addEventListener("resize", refresh);
  render();
  `;
  return page('WaveLeaf \u2013 Import multichannel WAV', body, script);
}

function messageHtml(title, lines) {
  const body =
    '<div class="head"><h1>' + LEAF + esc(title) + '</h1></div><div class="list" style="padding:10px 12px">' +
    lines.map((l) => '<p>' + esc(l) + '</p>').join('') +
    '</div><div class="bar"><span class="note"></span><button id="ok" class="primary">OK</button></div>';
  const script = `
  document.getElementById("ok").onclick = function () { send("OK"); };
  document.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === "Escape") send("OK"); });
  `;
  return page(title, body, script);
}

module.exports = { chooserHtml, messageHtml };
