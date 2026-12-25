'use strict';
// Runs the real interface script outside Max, with stand-ins for the objects Max provides.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const dir = path.join(__dirname, '..', 'WaveLeaf');

function createUi() {
  const sent = [];   // outlet calls: [outlet, ...args]
  const tasks = [];  // scheduled Tasks; run them with runTasks()
  let texts = [];    // what the last paint wrote: { text, x, y }
  let lines = [];    // the straight lines it drew: { from, to, color }
  let rects = [];    // the plain rectangles: { x, y, w, h, color }
  let pen = [0, 0], ink = [0, 0, 0, 1];
  let now = 1e12;

  const drawing = {
    text_measure: (t) => [String(t).length * 4.5, 10],
    set_source_rgba: (...c) => { ink = c; },
    move_to: (x, y) => { pen = [x, y]; },
    line_to: (x, y) => { lines.push({ from: pen, to: [x, y], color: ink }); pen = [x, y]; },
    rectangle: (x, y, w, h) => { rects.push({ x, y, w, h, color: ink }); },
    show_text: (t) => { texts.push({ text: String(t), x: pen[0], y: pen[1] }); },
  };
  const mgraphics = new Proxy(drawing, { get: (o, k) => (k in o ? o[k] : () => {}), set: () => true });

  // the hidden textedit used for typing names
  const editor = {
    value: '', hidden: 1, rect: null, look: {},
    setboxattr(name, ...v) {
      this.look[name] = v;
      if (name === 'hidden') this.hidden = v[0];
      if (name === 'presentation_rect') this.rect = v;
    },
    message(name, ...v) {
      if (name === 'set') this.value = v.join(' ');
      if (name === 'bang') ctx.text(...this.value.split(' '));
    },
  };

  class Task {
    constructor(fn, owner) { this.fn = fn; this.owner = owner; }
    schedule() { if (!tasks.includes(this)) tasks.push(this); }
    repeat() { this.repeats = true; this.schedule(); }
    cancel() { const i = tasks.indexOf(this); if (i >= 0) tasks.splice(i, 1); }
  }

  const ctx = vm.createContext({
    mgraphics, Task,
    Date: class { getTime() { return now; } },
    LiveAPI: class { constructor() { if (ui.liveFails) throw new Error('Live said no'); } },
    box: { rect: [0, 0, 664, 169], getboxattr: () => [0, 0, 664, 169], setboxattr: () => {} },
    max: { getcolor: (id) => ui.theme[id] },
    patcher: { getnamed: () => editor },
    outlet: (n, ...args) => { sent.push([n, ...args.flat()]); },
    arrayfromargs: (args) => Array.from(args),
    setcursor: () => {},
    post: () => {},
    include: (name) => { vm.runInContext(fs.readFileSync(path.join(dir, name), 'utf8'), ctx, { filename: name }); },
  });
  vm.runInContext(fs.readFileSync(path.join(dir, 'waveleaf.ui.js'), 'utf8'), ctx, { filename: 'waveleaf.ui.js' });

  const paint = () => { texts = []; lines = []; rects = []; ctx.paint(); };
  const ui = {
    ctx, sent, editor,
    theme: {},       // Live's colours by name; the interface's own where there is none
    send: (name, ...args) => ctx[name](...args),
    // Centre of a clickable area in a fresh drawing, or null.
    hit(id) {
      paint();
      const h = ctx.hits.find((e) => e.id === id);
      return h ? { x: h.x + h.w / 2, y: h.y + h.h / 2 } : null;
    },
    // As in Live: a press, then a drag message with button 0 for the release.
    click(x, y) { ui.drag([[x, y], [x, y]]); },
    clickOn(id) {
      const p = ui.hit(id);
      if (!p) throw new Error('nothing to click: ' + id);
      ui.click(p.x, p.y);
    },
    drag(points) {
      now += 150; // nobody clicks again sooner
      paint();
      ctx.onclick(...points[0], 1);
      points.slice(1).forEach((p, i) => ctx.ondrag && ctx.ondrag(...p, i === points.length - 2 ? 0 : 1));
    },
    texts: () => { paint(); return texts.map((t) => t.text); },
    rects: () => { paint(); return rects; },
    // where a moment of the recording is on the waveforms
    waveX(seconds, duration = 75) { paint(); return ctx.WAVE_X + (seconds / duration) * ctx.WAVE_W; },
    // the lines of the leaf in the file column: its bars, the gap along the middle, and the stem
    leaf: () => { paint(); return lines.filter((l) => l.from[0] < 104 && l.to[0] < 104 && l.from[1] < 90); },
    // channels whose rows are on screen
    visible: () => { paint(); return Array.from(ctx.hits).filter((h) => /^row\d+:box$/.test(h.id)).map((h) => parseInt(h.id.slice(3), 10)); },
    // everything sent to node.script under this name
    // everything sent to the player, and to its channel matrix, since the last call
    player: () => { const ours = (m) => (m[0] === 2 || m[0] === 3) && !['keep', 'recall'].includes(m[1]), out = sent.filter(ours).map((m) => m.slice(1)); for (let i = sent.length - 1; i >= 0; i--) if (ours(sent[i])) sent.splice(i, 1); return out; },
    // what the Set would hold now: the last text sent to the storage in the patch, or null
    kept: () => { paint(); ui.runTasks(); const k = sent.filter((m) => m[0] === 3 && m[1] === 'keep').pop(); return k ? k[2] : null; },
    // the player reports a position (seconds), as late as it would take to get there
    reach(seconds) {
      const p = ctx.st.play;
      now = Math.max(now, p.t0 + (seconds - p.from) * 1000);
      ctx.wl_playpos((seconds - (p.temp ? p.start : 0)) * 1000);
    },
    // moves the interface's clock forward, running its timers every 0.1 s
    wait(ms) { for (; ms > 0; ms -= 100) { now += Math.min(100, ms); ui.runTasks(); } },
    // Live is held up: time passes, and only then do the timers get one turn
    stall(ms) { now += ms; ui.runTasks(); },
    // what the window was last told, or null; and its messages by name
    shown: () => { const m = sent.filter((e) => e[0] === 4 && e[1] === 'wl_state').pop(); return m ? JSON.parse(decodeURIComponent(m[2])) : null; },
    toWindow: (name) => sent.filter((m) => m[0] === 4 && m[1] === name).map((m) => m.slice(2)),
    // a gesture in the window
    act: (...what) => ctx.wl_do(...what),
    toNode: (name) => sent.filter((m) => m[0] === 0 && m[1] === name).map((m) => m.slice(2)),
    runTasks() {
      const due = tasks.splice(0);
      tasks.push(...due.filter((t) => t.repeats));
      due.forEach((t) => t.fn.call(t.owner));
    },
  };
  return ui;
}

module.exports = { createUi };
