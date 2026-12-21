'use strict';
// HTML for the modal dialogs Live shows on behalf of the extension.

const STYLE = `
  *, *::before, *::after { box-sizing: border-box; }
  * { margin: 0; }
  :root {
    --bg: hsl(0, 0%, 21%); --panel: hsl(0, 0%, 16%); --input: hsl(0, 0%, 11%);
    --text: hsl(0, 0%, 80%); --dim: hsl(0, 0%, 50%); --border: hsl(0, 0%, 9%);
    --accent: hsl(31, 100%, 67%); --bad: hsl(0, 65%, 64%);
  }
  html, body { height: 100%; }
  body {
    background: var(--bg); color: var(--text);
    font-family: "AbletonSansSmall", -apple-system, "Segoe UI", sans-serif; font-size: 12px;
    -webkit-font-smoothing: antialiased; user-select: none; -webkit-user-select: none;
    display: flex; flex-direction: column; padding: 14px; gap: 10px;
  }
  .leaf { vertical-align: -3px; margin-right: 7px; }
  h1 { font-size: 13px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sub { color: var(--dim); }
  .warn { color: var(--bad); }
  .list { flex: 1; overflow-y: auto; background: var(--panel); border: 1px solid var(--border); padding: 4px 0; }
  .row { display: flex; align-items: center; gap: 8px; padding: 2px 10px; height: 26px; }
  .row.off .num, .row.off input[type=text] { opacity: 0.45; }
  .row.right { color: var(--dim); padding-left: 36px; height: 20px; }
  .num { width: 34px; color: var(--dim); text-align: right; font-variant-numeric: tabular-nums; }
  input[type=checkbox] { accent-color: var(--accent); width: 14px; height: 14px; }
  input[type=text] {
    flex: 1; min-width: 0; font: inherit; color: var(--text); background: var(--input);
    border: 1px solid var(--border); padding: 3px 6px; outline: none; user-select: text; -webkit-user-select: text;
  }
  input[type=text]:focus { border-color: var(--accent); }
  button {
    font: inherit; background: var(--panel); color: var(--text); border: 1px solid var(--border);
    height: 22px; padding: 0 12px; border-radius: 11px; cursor: pointer; white-space: nowrap;
  }
  button:hover { background: hsl(0, 0%, 13%); }
  button.primary { background: var(--accent); color: hsl(0, 0%, 7%); border-color: var(--accent); font-weight: 600; }
  button.primary:disabled { opacity: 0.4; cursor: default; }
  button.link { width: 62px; padding: 0; color: var(--dim); }
  button.link.on { color: hsl(0, 0%, 7%); background: var(--accent); border-color: var(--accent); }
  button.link.none { visibility: hidden; }
  .bar { display: flex; gap: 8px; align-items: center; }
  .grow { flex: 1; }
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

const LEAF = '<svg class="leaf" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">' +
  '<path d="M2 14C2 6 6 2 14 2c0 8-4 12-12 12z" fill="hsl(128, 45%, 58%)"/>' +
  '<path d="M3 13l8-8" stroke="hsl(0, 0%, 21%)" stroke-width="1.2" fill="none"/></svg>';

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

// The channel chooser. Sends back JSON { channels, pairs, names } or "CANCEL".
function chooserHtml(info) {
  const f = info.format;
  const data = {
    channels: info.channels.map((c) => ({ index: c.index, name: c.name })),
    pairs: info.suggestedPairs,
  };
  const meta = [f.channels + ' channels', f.bitsPerSample + '-bit' + (f.isFloat ? ' float' : ''), f.sampleRate / 1000 + ' kHz', formatDuration(info.duration)];
  if (info.recorder) meta.push(info.recorder);
  if (info.ixml && (info.ixml.scene || info.ixml.take)) meta.push('Scene ' + (info.ixml.scene || '-') + ', take ' + (info.ixml.take || '-'));
  const warnings = info.warnings.map((w) => '<p class="warn">' + esc(w) + '</p>').join('');
  const body =
    '<h1>' + LEAF + esc(info.fileName) + '</h1>' +
    '<p class="sub">' + esc(meta.join('  \u00b7  ')) + '</p>' + warnings +
    '<div class="list" id="list"></div>' +
    '<div class="bar"><button id="all">All</button><button id="none">None</button><span class="grow"></span>' +
    '<span class="sub" id="count"></span><button id="cancel">Cancel</button><button id="go" class="primary">Import</button></div>';
  const script = `
  var DATA = ${JSON.stringify(data).replace(/</g, '\\u003c')};
  var n = DATA.channels.length;
  var sel = [], names = {}, pair = {}; // pair[left] = right
  for (var i = 0; i < n; i++) sel.push(true);
  DATA.pairs.forEach(function (p) { pair[p.left] = p.right; names[p.left] = p.name; });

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
  function refreshCount() {
    var tracks = plan().names, count = Object.keys(tracks).length;
    document.getElementById("count").textContent = count + (count === 1 ? " track" : " tracks");
    document.getElementById("go").disabled = count === 0;
  }
  function render() {
    var list = document.getElementById("list");
    list.textContent = "";
    for (var ch = 1; ch <= n; ch++) (function (ch) {
      var row = document.createElement("div");
      var left = rightOf(ch);
      if (left) {
        row.className = "row right";
        row.textContent = ch + "  right channel of " + left;
        list.appendChild(row);
        return;
      }
      row.className = "row" + (sel[ch - 1] ? "" : " off");
      var box = document.createElement("input");
      box.type = "checkbox"; box.checked = sel[ch - 1];
      box.onchange = function () { sel[ch - 1] = box.checked; row.className = "row" + (box.checked ? "" : " off"); refreshCount(); };
      var num = document.createElement("span");
      num.className = "num"; num.textContent = pair[ch] ? ch + "+" + pair[ch] : String(ch);
      var name = document.createElement("input");
      name.type = "text"; name.spellcheck = false;
      name.value = names[ch] || defaultName(ch);
      name.oninput = function () { names[ch] = name.value; };
      var link = document.createElement("button");
      var canPair = pair[ch] || (ch < n && !pair[ch + 1]);
      link.className = "link" + (pair[ch] ? " on" : "") + (canPair ? "" : " none");
      link.textContent = "Stereo";
      link.title = pair[ch] ? "Split back into two mono tracks" : "Join with channel " + (ch + 1) + " as one stereo track";
      link.onclick = function () {
        if (pair[ch]) { delete pair[ch]; delete names[ch]; }
        else { pair[ch] = ch + 1; sel[ch] = sel[ch - 1]; delete names[ch]; delete names[ch + 1]; }
        render();
      };
      row.appendChild(box); row.appendChild(num); row.appendChild(name); row.appendChild(link);
      list.appendChild(row);
    })(ch);
    refreshCount();
  }
  function setAll(on) { for (var i = 0; i < n; i++) sel[i] = on; render(); }
  document.getElementById("all").onclick = function () { setAll(true); };
  document.getElementById("none").onclick = function () { setAll(false); };
  document.getElementById("cancel").onclick = function () { send("CANCEL"); };
  document.getElementById("go").onclick = function () { send(JSON.stringify(plan())); };
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") send("CANCEL");
    else if (e.key === "Enter" && !document.getElementById("go").disabled) send(JSON.stringify(plan()));
  });
  render();
  `;
  return page('WaveLeaf \u2013 Import multichannel WAV', body, script);
}

function messageHtml(title, lines) {
  const body =
    '<h1>' + LEAF + esc(title) + '</h1><div class="list" style="padding:10px 12px">' +
    lines.map((l) => '<p>' + esc(l) + '</p>').join('') +
    '</div><div class="bar"><span class="grow"></span><button id="ok" class="primary">OK</button></div>';
  const script = `
  document.getElementById("ok").onclick = function () { send("OK"); };
  document.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === "Escape") send("OK"); });
  `;
  return page(title, body, script);
}

module.exports = { chooserHtml, messageHtml };
