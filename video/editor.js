// The texts beside the video in the preview page. Choosing one shows the moment it is on the screen,
// typing changes the video at once, and every change is saved to its file (tools/video-text.js).
// The script also shows each line's voice, and whether it still says the words (tools/video-script.js).
function editor(main, frame, canvas, show) {
  var panel = main.appendChild(document.createElement('section')); panel.className = 'texts'; panel.setAttribute('aria-label', 'Texts');
  panel.innerHTML = '<div class="head"><h1>Texts</h1><div id="saved" role="status">Click a text to change it</div></div>';
  // under the video, where it doesn't move the list
  var sound = frame.parentNode.appendChild(document.createElement('div')), making = false; sound.className = 'sound'; sound.hidden = true; sound.innerHTML = '<span>The video doesn\u2019t have the latest voices or timing yet.</span><button>Update sound</button>';
  var here = frame.appendChild(document.createElement('div')); here.id = 'here';
  var fields = {}, waiting = {}, sending = false, timer = 0, changes = 0, hits = [], pointer = null, active = null;
  var status = document.getElementById('saved');
  function say(s, bad) { status.textContent = s; status.className = bad ? 'bad' : ''; }

  // ---- when each text is on the screen: every quarter of a second is drawn once, very small ----
  var moments = {};
  (function () {
    var c = document.createElement('canvas'); c.width = 64; c.height = 36;
    var g = c.getContext('2d'), size = {};
    for (var t = 0; t < CUT.length; t += 0.25) {
      TOUCH = []; g.setTransform(0.1, 0, 0, 0.1, 0, 0); g.save(); whole(g, t); g.restore();
      TOUCH.forEach(function (h) {
        var s = Math.round(h.a * h.h), m = moments[h.id];
        if (!m || s > size[h.id]) { size[h.id] = s; moments[h.id] = [t]; } else if (s === size[h.id] && t - m[m.length - 1] < 0.3) m.push(t);
      });
    }
    TOUCH = null;
    Object.keys(moments).forEach(function (id) { var m = moments[id]; moments[id] = m[m.length >> 1]; });
  })();

  // ---- the values: a text of the video, or for a line of the script its words, delivery, pause, level or reading ----
  var DELIVERY = /^(\[[^\]]*\] ?)*/;
  function split(id) { var i = id.indexOf('/'); return [id.slice(0, i), id.slice(i + 1)]; }
  function line(id) { var k = split(id); return /^(spoken|delivery|pause|level|reading)$/.test(k[0]) ? SCRIPT.filter(function (l) { return l.file === k[1]; })[0] : null; }
  function delivery(text) { return DELIVERY.exec(text)[0].replace(/\] ?\[/g, ', ').replace(/[[\]]/g, '').trim(); }
  function current(id) {
    var l = line(id), part = split(id)[0];
    if (!l) return (WORDS[part] || {})[split(id)[1]];
    return part === 'spoken' ? l.text.replace(DELIVERY, '') : part === 'delivery' ? delivery(l.text) : part === 'reading' ? l.reading || 1 : l[part];
  }
  function apply(id, value) {
    var l = line(id), k = split(id);
    if (!l) { if (WORDS[k[0]]) WORDS[k[0]][k[1]] = value; if (k[0] === 'names' || k[0] === '32 channels') showNames(); return; }
    if (k[0] === 'spoken') l.text = DELIVERY.exec(l.text)[0] + value;
    else if (k[0] === 'delivery') { value = value.replace(/[[\]]/g, '').trim(); l.text = (value ? '[' + value + '] ' : '') + l.text.replace(DELIVERY, ''); } else l[k[0]] = value;
    FOREST.lines.forEach(function (f) { if (f.file === l.file) f.text = l.text; });
  }
  function change(id, value) { apply(id, value); waiting[id] = value; changes++; say('Saving\u2026'); clearTimeout(timer); timer = setTimeout(flush, 400); }

  // ---- the list ----
  function add(parent, tag, name, text) { var e = parent.appendChild(document.createElement(tag)); if (name) e.className = name; if (text) e.textContent = text; return e; }
  function clock(at) { return Math.floor(at / 60) + ':' + ('0' + Math.floor(at % 60)).slice(-2); }
  // Connects a field with a value. at: the moment of the video to show when it is chosen
  function connect(id, row, f, at) {
    var isNumber = f.type === 'number';
    f.value = current(id); fields[id] = { row: row, field: f, before: f.value };
    f.onfocus = function () { active = id; fields[id].before = f.value; if (at !== undefined) show(hits.some(function (h) { return h.id === id && h.a > 0.5; }) ? null : at); };
    f.onblur = function () { if (active === id) active = null; if (isNumber) f.value = current(id); flush(); };
    f.oninput = function () {
      if (isNumber) { var v = f.validity; if (f.value !== '' && !v.badInput && !v.rangeUnderflow && !v.rangeOverflow) change(id, +f.value); return; }
      if (/[\r\n]/.test(f.value)) f.value = f.value.replace(/[\r\n]+/g, ' ');
      change(id, f.value);
    };
    f.onkeydown = function (e) {
      if (e.isComposing) return;
      if (e.key === 'Enter') { e.preventDefault(); f.blur(); }
      if (e.key === 'Escape') { if (f.value !== fields[id].before) { f.value = fields[id].before; f.oninput(); } f.blur(); }
    };
  }
  function group(title, ids, names) {
    if (!ids.length) return;
    add(panel, 'h2', '', title);
    var box = add(panel, 'div', names ? 'names' : '');
    ids.forEach(function (id) {
      var row = add(box, 'label', 'line'), f = add(row, 'textarea'), at = moments[id];
      f.rows = 1; f.maxLength = names ? 40 : 300; f.spellcheck = !names;
      f.placeholder = names ? split(id)[1] : 'No text'; f.setAttribute('aria-label', title + ', ' + split(id)[1]);
      add(row, 'span', '', at === undefined ? '' : clock(at));
      connect(id, row, f, at);
    });
  }
  function all(part) { return Object.keys(WORDS[part] || {}).map(function (k) { return part + '/' + k; }); }

  // ---- the script ----
  var says = {}, open = null, pressed = false, voice = new Audio(), heard = null, need;
  var PLAY = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 1v10l8-5z"/></svg>', STOP = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 2h8v8H2z"/></svg>';
  // When a line is heard in the video: first through one microphone or the other, then with everything together
  function times(l) {
    return [[CUT.listen, CUT.compare, CUT.listenFrom], [CUT.compare, CUT.stop, CUT.compareFrom], [CUT.play, CUT.length - 1, FOREST.range.start]].map(function (w) {
      return [w[0] + l.from - w[2], Math.min(w[1], w[0] + l.to - w[2]), w[0], w[1]];
    }).filter(function (w) { return w[0] >= w[2] - 0.05 && w[0] <= w[3] - 0.5; });
  }
  function hush() { voice.pause(); if (heard) { says[heard].play.innerHTML = PLAY; says[heard].play.setAttribute('aria-label', 'Play this line'); } heard = null; }
  voice.onended = hush;
  function hear(file) {
    var was = heard, f = says[file].readings[current('reading/' + file) - 1]; hush();
    if (was === file || !f) return;
    show(null); heard = file; voice.src = f.url; says[file].play.innerHTML = STOP; says[file].play.setAttribute('aria-label', 'Stop');
    voice.play().catch(function (e) { if (e.name !== 'AbortError') { hush(); say('This voice can\u2019t be played.', true); } });
  }
  // Shows the settings of a line and hides those of the line before. The chosen line stays where it is on the screen.
  function opened(file) {
    if (open === file) return;
    var row = says[file] && says[file].row, top = row && row.getBoundingClientRect().top;
    if (says[open]) says[open].row.classList.remove('open');
    open = file; if (!row) return;
    row.classList.add('open');
    var moved = row.getBoundingClientRect().top - top; panel.scrollTop += moved;
    moved = row.getBoundingClientRect().top - top; if (moved) scrollBy(0, moved);
    row.scrollIntoView({ block: 'nearest' });
  }
  function setting(box, name, id, kind) {
    var l = add(box, 'label', '', name), f = add(l, 'input'); f.type = kind ? 'number' : 'text';
    if (kind) { f.min = kind[0]; f.max = kind[1]; f.step = kind[2]; } else { f.maxLength = 80; f.placeholder = 'Plain'; }
    connect(id, says[split(id)[1]].row, f);
  }
  function script() {
    var h = add(panel, 'h2', 'script', 'Script'); need = add(h, 'span', 'old');
    add(panel, 'p', 'note', 'What the voices say. The lines on the screen are also the subtitles.');
    SCRIPT.forEach(function (l) {
      if (!l.file) { add(panel, 'div', 'step', l.sound.charAt(0).toUpperCase() + l.sound.slice(1)); return; }
      var row = add(panel, 'div', 'say'), who = add(row, 'div', 'who'), s = says[l.file] = { row: row, readings: [] }, file = l.file, id = 'spoken/' + file;
      var rec = FOREST.lines.filter(function (f) { return f.file === file; })[0]; s.times = rec ? times(rec) : [];
      var at = moments[id] !== undefined ? moments[id] : s.times.length ? s.times[0][0] + 0.1 : undefined;
      add(who, 'b', '', file.replace(/^\S+ /, '')); s.how = add(who, 'span');
      add(who, 'span', 'time', at === undefined ? 'Not in the video' : clock(at));
      s.play = add(who, 'button'); s.play.innerHTML = PLAY; s.play.setAttribute('aria-label', 'Play this line'); s.play.onclick = function () { hear(file); };
      var f = add(row, 'textarea'); f.rows = 1; f.maxLength = 300; f.placeholder = 'No text'; f.setAttribute('aria-label', 'Line ' + file); connect(id, row, f, at);
      s.old = add(row, 'div', 'old'); s.old.hidden = true; s.oldText = add(s.old, 'span'); s.old.appendChild(document.createTextNode(' '));
      s.fits = add(s.old, 'button', '', 'Keep this voice'); s.fits.title = 'The voice fits these words: stop marking the line';
      s.fits.onclick = function () { saved().then(function () { return post('/said', { line: file }); }).then(refresh).catch(function (e) { say(e.message, true); }); };
      var set = add(row, 'div', 'set');
      setting(set, 'Delivery', 'delivery/' + file);
      var two = add(add(set, 'div', '', 'Reading'), 'div', 'two');
      s.pick = [1, 2].map(function (n) { var b = add(two, 'button', '', String(n)); b.setAttribute('aria-label', 'Reading ' + n); b.onclick = function () { if (current('reading/' + file) !== n) { hush(); change('reading/' + file, n); marks(); } hear(file); }; return b; });
      setting(set, 'Pause before, seconds', 'pause/' + file, [0, 30, 0.1]);
      setting(set, 'Loudness, dB', 'level/' + file, [-60, 0, 1]);
      row.addEventListener('focusin', function () { if (!pressed) opened(file); });
      row.addEventListener('click', function (e) { opened(file); if (e.target === row || e.target.parentNode === who && e.target.tagName !== 'BUTTON') f.focus(); });
    });
    // With the mouse a line opens after the click, so nothing moves away under the pointer.
    addEventListener('pointerdown', function () { pressed = true; }, true);
    addEventListener('click', function (e) { pressed = false; if (panel.contains(e.target) && !e.target.closest('.say')) opened(null); });
    ['pointercancel', 'keydown'].forEach(function (k) { addEventListener(k, function () { pressed = false; }, true); });
  }
  // What each line's voice says, compared with the script
  function marks() {
    var n = 0;
    Object.keys(says).forEach(function (file) {
      var s = says[file], l = line('spoken/' + file); if (!l) return;
      var chosen = current('reading/' + file), f = s.readings[chosen - 1];
      s.how.textContent = delivery(l.text); s.play.disabled = !f;
      s.pick.forEach(function (b, i) { b.setAttribute('aria-pressed', chosen === i + 1); b.disabled = !s.readings[i] && chosen !== i + 1; });
      var old = !f || f.old; s.old.hidden = !old || !s.known; s.fits.hidden = !f;
      if (!old || !s.known) return;
      n++;
      var words = f && f.says.replace(DELIVERY, ''), same = f && words.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() === current('spoken/' + file).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
      s.oldText.textContent = !f ? 'There is no voice for this line yet.' : same ? 'The voice was made as \u201c' + (delivery(f.says) || 'plain') + '\u201d.' : 'The voice still says \u201c' + words + '\u201d';
    });
    need.textContent = !n ? '' : n === 1 ? '1 line needs a new voice: ask Claude' : n + ' lines need new voices: ask Claude';
  }

  group('Captions', all('captions'));
  script();
  group('End card', all('end card'));
  group('Names in the recording', all('names'), true);
  group('Names in the 32-channel recording', all('32 channels'), true);

  // ---- saving, one text after the other ----
  function post(to, what) {
    return fetch(to, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(what) }).catch(function () { throw new Error('The preview has stopped. Start it again.'); }).then(function (r) {
      return r.text().then(function (s) { if (!r.ok) throw new Error(s); });
    });
  }
  function flush() {
    clearTimeout(timer);
    var id = Object.keys(waiting)[0];
    if (sending || !id) return;
    var value = waiting[id]; sending = true;
    post('/text', { id: id, value: value }).then(function () {
      sending = false; if (waiting[id] === value) delete waiting[id];
      if (Object.keys(waiting).length) flush(); else { say('Saved'); refresh(); }
    }).catch(function (e) { sending = false; say('Not saved. ' + e.message, true); timer = setTimeout(flush, 3000); });
  }
  // Waits until everything typed so far is in the files
  function saved() { return new Promise(function (ok) { (function look() { if (!sending && !Object.keys(waiting).length) ok(); else { flush(); setTimeout(look, 50); } })(); }); }
  addEventListener('pagehide', function () {
    Object.keys(waiting).forEach(function (id) { fetch('/text', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: id, value: waiting[id] }) }); });
  });
  // Texts and voices changed in the files themselves appear here too.
  var wrong = false, files = SCRIPT.map(function (l) { return l.file || l.sound; }).join('/');
  function refresh() {
    if (sending || Object.keys(waiting).length) return;
    var seen = changes, words = WORDS, lines = SCRIPT, texts = FOREST.lines.map(function (l) { return l.text; });
    return Promise.all([fetch('/script').then(function (r) { return r.ok ? r.json() : null; }), readTexts()]).then(function (d) {
      if (seen !== changes) { WORDS = words; SCRIPT = lines; FOREST.lines.forEach(function (l, i) { l.text = texts[i]; }); Object.keys(waiting).forEach(function (id) { apply(id, waiting[id]); }); return; }
      if (wrong) { wrong = false; say('Saved'); }
      if (['names', '32 channels'].some(function (k) { return JSON.stringify(words[k]) !== JSON.stringify(WORDS[k]); })) showNames();
      if (files !== SCRIPT.map(function (l) { return l.file || l.sound; }).join('/')) { again(); return; }
      Object.keys(fields).forEach(function (id) {
        var v = current(id), f = fields[id].field;
        if (v !== undefined && f.value !== String(v) && !(active === id && (f.type === 'number' || split(id)[0] === 'delivery'))) f.value = v;
      });
      if (!d[0]) return;
      Object.keys(says).forEach(function (file) { says[file].readings = d[0].lines[file] || []; says[file].known = true; });
      marks(); if (!making) { sound.hidden = d[0].ready; }
    }).catch(function (e) { if (/typing mistake/.test(e.message)) { wrong = true; say(e.message, true); } });
  }
  setInterval(function () { if (!document.hidden) refresh(); }, 2000);

  // ---- making the sound again: the scenes move with it, so the page then opens afresh at the same place ----
  var update = sound.lastChild;
  function again() {
    if (active || Object.keys(waiting).length || sending) { setTimeout(again, 300); return; }
    sessionStorage.again = JSON.stringify({ t: show(null), top: panel.scrollTop, page: scrollY, open: open }); location.reload();
  }
  update.onclick = function () {
    hush(); show(null); making = update.disabled = true; update.textContent = 'Updating\u2026';
    saved().then(function () { return post('/sound', {}); }).then(again).catch(function (e) { making = update.disabled = false; update.textContent = 'Update sound'; sound.firstChild.textContent = 'The sound was not made. ' + e.message; });
  };
  try {
    var back = JSON.parse(sessionStorage.again); delete sessionStorage.again;
    opened(back.open); requestAnimationFrame(function () { panel.scrollTop = back.top; scrollTo(0, back.page); });
  } catch (e) { /* opened for the first time */ }
  refresh();

  // In a narrow window the video stays at the top: a chosen text must not end up behind it.
  new ResizeObserver(function () {
    var film = frame.parentNode, m = panel.offsetLeft < film.offsetLeft + 10 ? film.offsetHeight + 8 : 44;
    Object.keys(fields).forEach(function (id) { fields[id].row.style.scrollMarginTop = fields[id].field.style.scrollMarginTop = m + 'px'; });
  }).observe(main);

  // ---- the texts in the picture ----
  function under(e) {
    var r = canvas.getBoundingClientRect(), x = (e.clientX - r.left) * 640 / r.width, y = (e.clientY - r.top) * 640 / r.width;
    return hits.filter(function (h) { return fields[h.id] && x >= h.x - 3 && x <= h.x + h.w + 3 && y >= h.y - 2 && y <= h.y + h.h + 2; }).pop();
  }
  canvas.onpointermove = function (e) { pointer = e; };
  canvas.onpointerleave = function () { pointer = null; };
  canvas.onclick = function (e) {
    var h = under(e); if (!h) return;
    pressed = false;
    var f = fields[h.id].field; f.focus({ preventScroll: true }); f.select(); fields[h.id].row.scrollIntoView({ block: 'nearest' });
  };
  return {
    // Called with every picture: what is on it, and whether the video is playing
    shown: function (list, playing, t) {
      hits = list; TOUCH = null;
      var on = {}; list.forEach(function (h) { if (h.a > 0.5) on[h.id] = true; });
      Object.keys(fields).forEach(function (id) { if (line(id)) return; var n = !!on[id] && !/^(names|32)/.test(id); if (fields[id].now !== n) { fields[id].now = n; fields[id].row.classList.toggle('now', n); } });
      if (playing && heard) hush();
      Object.keys(says).forEach(function (file) { var s = says[file], n = s.times.some(function (w) { return t >= w[0] && t <= w[1]; }); if (s.now !== n) { s.now = n; s.row.classList.toggle('now', n); } });
      var over = pointer && under(pointer), h = active && !playing ? list.filter(function (q) { return q.id === active; }).pop() : null;
      canvas.style.cursor = over ? 'text' : '';
      h = h || over;
      here.style.display = h && h.w ? 'block' : 'none'; here.className = h && h.id === active ? '' : 'over';
      if (h) { var k = 100 / 640; here.style.left = 'calc(' + h.x * k + '% - 5px)'; here.style.top = 'calc(' + h.y / 360 * 100 + '% - 3px)'; here.style.width = 'calc(' + h.w * k + '% + 10px)'; here.style.height = 'calc(' + h.h / 360 * 100 + '% + 6px)'; }
    }
  };
}
