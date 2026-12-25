'use strict';
// Generates WaveLeaf/WaveLeaf.amxd (unfrozen Max for Live audio effect) and WaveLeaf/WaveLeaf.maxpat.
// Run: node tools/build-device.js
const fs = require('fs');
const path = require('path');

const UI_W = 664; // the jsui covers the whole device
const LEFT = 104; // file column drawn by the jsui (keep in step with waveleaf.ui.js)
const DROP_W = 96;
const H = 169;

let n = 0;
const boxes = [];
const lines = [];
function box(props) {
  const id = 'obj-' + ++n;
  boxes.push({ box: Object.assign({ id }, props) });
  return id;
}
function obj(text, x, y, ins, outs, extra) {
  return box(Object.assign({ maxclass: 'newobj', text, numinlets: ins, numoutlets: outs.length, outlettype: outs, patching_rect: [x, y, Math.max(60, text.length * 7 + 14), 22] }, extra || {}));
}
function wire(a, ao, b, bi) {
  lines.push({ patchline: { source: [a, ao], destination: [b, bi || 0] } });
}

// audio passes straight through
const pin = obj('plugin~', 20, 20, 2, ['signal', 'signal']);
const pout = obj('plugout~', 20, 60, 2, ['signal', 'signal']);
wire(pin, 0, pout, 0);
wire(pin, 1, pout, 1);

const thisdev = obj('live.thisdevice', 160, 20, 1, ['bang', 'int', 'int']);
const start = box({ maxclass: 'message', text: 'script start', numinlets: 2, numoutlets: 1, outlettype: [''], patching_rect: [160, 60, 80, 22] });
const node = obj('node.script waveleaf.node.js', 160, 260, 1, ['', ''], {
  saved_object_attributes: { autostart: 0, defer: 0, watch: 0 },
  textfile: { filename: 'waveleaf.node.js', flags: 0, embed: 0, autowatch: 1 },
});
wire(thisdev, 0, start, 0);
wire(start, 0, node, 0);

// Invisible drop target. Added to the front later so it sits over the drop zone
// that the jsui draws in its left column.
const dropBox = {
  box: {
    id: 'obj-' + ++n, maxclass: 'dropfile', numinlets: 1, numoutlets: 2, outlettype: ['', ''], border: 0.0,
    patching_rect: [300, 20, DROP_W, 110], presentation: 1, presentation_rect: [8, 8, LEFT - 16, H - 16 - 26],
  },
};
const drop = dropBox.box.id;
const prepend = obj('prepend inspect', 300, 200, 1, ['']);
const dialog = obj('opendialog', 420, 160, 1, ['', 'bang']);
wire(drop, 0, prepend, 0);
wire(dialog, 0, prepend, 0);
wire(prepend, 0, node, 0);

const ui = box({
  maxclass: 'jsui', filename: 'waveleaf.ui.js', border: 0, parameter_enable: 0, numinlets: 1, numoutlets: 5, outlettype: ['', '', '', '', ''],
  patching_rect: [160, 320, UI_W, H], presentation: 1, presentation_rect: [0, 0, UI_W, H],
});
// Levels for the window go straight to it; everything else from Node is for the device.
const fromNode = obj('route wl_lane wl_strip wl_fine', 160, 290, 1, ['', '', '', '']);
wire(node, 0, fromNode, 0);
wire(fromNode, 3, ui, 0);
wire(ui, 0, node, 0);
wire(ui, 1, dialog, 0);

// In-place name editor. Listed first so it sits in front of the jsui; the jsui script
// moves it over the clicked row and hides it again afterwards.
const nameEdit = {
  box: {
    id: 'obj-' + ++n, maxclass: 'textedit', varname: 'wlname', numinlets: 1, numoutlets: 4, outlettype: ['', 'int', '', ''],
    keymode: 1, lines: 1, wordwrap: 0, autoscroll: 1, outputmode: 1, border: 0, rounded: 0, fontname: 'Ableton Sans Medium', fontsize: 9.5,
    bgcolor: [0.05, 0.05, 0.05, 1.0], textcolor: [1.0, 0.82, 0.5, 1.0],
    patching_rect: [300, 520, 100, 18], presentation: 1, presentation_rect: [LEFT + 40, 30, 120, 16], hidden: 1,
  },
};
boxes.unshift(dropBox);
boxes.unshift(nameEdit);
wire(nameEdit.box.id, 0, ui, 0);

// Player: plays the recording itself. The jsui's third outlet drives it. A matrix, driven by
// the fourth, sends one channel or a pair into the track. The jsui gets back the position
// (milliseconds in the file) and a bang when playback ends.
const CH = 32; // as many as the interface lists
const signals = (count) => new Array(count).fill('signal');
const player = obj('sfplay~ ' + CH + ' 0 1', 20, 400, 2, signals(CH + 1).concat('bang')); // channels, default buffer, position outlet
const matrix = obj('matrix~ ' + CH + ' 2 0.', 20, 440, CH, signals(2).concat('list'));
const position = obj('snapshot~ 40', 300, 440, 2, ['float']);
const playPos = obj('prepend wl_playpos', 300, 480, 1, ['']);
const playDone = obj('prepend wl_playdone', 440, 480, 1, ['']);
const control = obj('route matrix snap keep recall', 440, 400, 1, ['', '', '', '', '']);
wire(ui, 2, player, 0);
for (let i = 0; i < CH; i++) wire(player, i, matrix, i);
wire(matrix, 0, pout, 0);
wire(matrix, 1, pout, 1);
wire(player, CH, position, 0);
wire(position, 0, playPos, 0);
wire(playPos, 0, ui, 0);
wire(player, CH + 1, playDone, 0);
wire(playDone, 0, ui, 0);
wire(ui, 3, control, 0);
wire(control, 0, matrix, 0);
wire(control, 1, position, 0);

// What the Set remembers: a stored parameter that holds one word of text, as in Max's own
// M4L.api.SaveString. It gives the text back when the Set opens, and on a bang. (Its 'assign'
// message is for numbers only: before a text, the word itself is stored.)
const STATE = 'WaveLeaf State';
const store = obj('pattr wlstate', 440, 540, 1, ['', '', ''], {
  varname: 'wlstate',
  saved_object_attributes: { parameter_enable: 1, parameter_mappable: 0 },
  saved_attribute_attributes: { valueof: { parameter_type: 3, parameter_invisible: 1, parameter_longname: STATE, parameter_shortname: STATE, parameter_initial_enable: 0, parameter_linknames: 0, parameter_modmode: 0, parameter_order: 0, parameter_speedlim: 0.0 } },
});
const restore = obj('prepend wl_restore', 440, 580, 1, ['']);
wire(control, 2, store, 0);
wire(control, 3, store, 0);
wire(store, 0, restore, 0);
wire(restore, 0, ui, 0);

// The window: a subpatch that floats in front of Live. It holds the window's jsui, a text
// box for typing in it, and thispatcher, which shapes the window. pcontrol opens a subpatch
// only if it has an inlet.
const WINDOW = [940, 522];
const VERSION = { major: 8, minor: 6, revision: 2, architecture: 'x64', modernui: 1 };
function windowPatcher() {
  const inner = [], cords = [];
  const add = (id, props) => { inner.push({ box: Object.assign({ id }, props) }); return id; };
  const join = (a, ao, b) => cords.push({ patchline: { source: [a, ao], destination: [b, 0] } });
  // listed first, so that it sits in front of the jsui
  const type = add('win-type', {
    maxclass: 'textedit', varname: 'wlwname', numinlets: 1, numoutlets: 4, outlettype: ['', 'int', '', ''],
    keymode: 1, lines: 1, wordwrap: 0, autoscroll: 1, outputmode: 1, border: 0, rounded: 0, fontname: 'Ableton Sans Medium', fontsize: 9.5,
    bgcolor: [0.05, 0.05, 0.05, 1.0], textcolor: [1.0, 0.82, 0.5, 1.0], patching_rect: [20, 600, 120, 18], presentation: 1, presentation_rect: [20, 20, 120, 16], hidden: 1,
  });
  const face = add('win-ui', {
    maxclass: 'jsui', filename: 'waveleaf.window.js', border: 0, parameter_enable: 0, numinlets: 1, numoutlets: 2, outlettype: ['', ''],
    patching_rect: [0, 0, ...WINDOW], presentation: 1, presentation_rect: [0, 0, ...WINDOW],
  });
  const into = add('win-in', { maxclass: 'inlet', index: 1, comment: '', numinlets: 0, numoutlets: 1, outlettype: [''], patching_rect: [300, 560, 30, 30] });
  const out = add('win-out', { maxclass: 'outlet', index: 1, comment: '', numinlets: 1, numoutlets: 0, patching_rect: [300, 660, 30, 30] });
  const load = add('win-load', { maxclass: 'newobj', text: 'loadbang', numinlets: 1, numoutlets: 1, outlettype: ['bang'], patching_rect: [400, 560, 60, 22] });
  const shape = add('win-shape', {
    maxclass: 'message', numinlets: 2, numoutlets: 1, outlettype: [''], patching_rect: [400, 600, 500, 22],
    text: 'window flags float, window flags grow, window flags nozoom, window flags nominimize, window flags close, window flags nomenu, window flags noscroll, window title, title WaveLeaf, window exec',
  });
  const self = add('win-self', { maxclass: 'newobj', text: 'thispatcher', numinlets: 1, numoutlets: 2, outlettype: ['', ''], patching_rect: [400, 660, 80, 22] });
  join(into, 0, face);
  join(face, 0, out);
  // 'where': the pointer first, then the screens. trigger goes from right to left.
  const box = (id, text, ins, outs, x, y) => add(id, { maxclass: 'newobj', text, numinlets: ins, numoutlets: outs, outlettype: new Array(outs).fill(''), patching_rect: [x, y, 110, 22] });
  const where = box('win-where', 'route where', 1, 2, 560, 560);
  const first = box('win-first', 'trigger bang bang', 1, 2, 560, 590);
  const mouse = box('win-mouse', 'mousestate', 1, 9, 700, 620);
  const pair = box('win-pair', 'pack 0 0', 2, 1, 700, 650);
  const point = box('win-point', 'prepend wl_pointer', 1, 1, 700, 680);
  const screens = box('win-screens', 'screensize', 1, 2, 560, 620);
  const every = box('win-every', 'prepend wl_screens', 1, 1, 560, 710);
  const main = box('win-main', 'prepend wl_screen', 1, 1, 560, 680);
  join(face, 1, where);
  join(where, 1, self);
  join(where, 0, first);
  join(first, 1, mouse);
  join(first, 0, screens);
  // the y goes in before the x, which sends both
  cords.push({ patchline: { source: [mouse, 2], destination: [pair, 1] } });
  join(mouse, 1, pair);
  join(pair, 0, point);
  join(point, 0, face);
  join(screens, 1, every);
  join(every, 0, face);
  join(screens, 0, main);
  join(main, 0, face);
  join(type, 0, face);
  join(load, 0, shape);
  join(shape, 0, self);
  return { fileversion: 1, appversion: VERSION, classnamespace: 'box', rect: [260, 140, ...WINDOW], openinpresentation: 1, toolbarvisible: 0, boxes: inner, lines: cords };
}
const win = obj('p window', 560, 640, 1, [''], {
  patcher: windowPatcher(), saved_object_attributes: { description: '', digest: '', globalpatchername: '', tags: '' },
});
const toWindow = obj('route window', 560, 540, 1, ['', '']);
const openClose = obj('pcontrol', 560, 590, 1, ['']);
wire(ui, 4, toWindow, 0);
wire(toWindow, 0, openClose, 0);
wire(openClose, 0, win, 0);
wire(toWindow, 1, win, 0);
wire(win, 0, ui, 0);
['wl_lane', 'wl_strip', 'wl_fine'].forEach((name, i) => {
  const named = obj('prepend ' + name, 700 + i * 120, 540, 1, ['']);
  wire(fromNode, i, named, 0);
  wire(named, 0, win, 0);
});

const patcher = {
  patcher: {
    fileversion: 1,
    appversion: VERSION,
    classnamespace: 'box',
    rect: [100, 100, 900, 600],
    openinpresentation: 1,
    default_fontsize: 10.0,
    default_fontname: 'Arial Bold',
    gridsize: [8.0, 8.0],
    boxes,
    lines,
    parameters: { [store]: [STATE, STATE, 0] },
  },
};

const json = Buffer.from(JSON.stringify(patcher, null, '\t') + '\n', 'utf8');
const head = Buffer.alloc(32);
head.write('ampf', 0, 'latin1');
head.writeUInt32LE(4, 4);
head.write('aaaa', 8, 'latin1'); // audio effect
head.write('meta', 12, 'latin1');
head.writeUInt32LE(4, 16);
head.writeUInt32LE(0, 20);
head.write('ptch', 24, 'latin1');
head.writeUInt32LE(json.length, 28);

const dir = path.join(__dirname, '..', 'WaveLeaf');
fs.writeFileSync(path.join(dir, 'WaveLeaf.amxd'), Buffer.concat([head, json]));
console.log('Wrote ' + path.join(dir, 'WaveLeaf.amxd') + ' (' + (json.length + 32) + ' bytes)');
