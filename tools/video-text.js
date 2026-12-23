'use strict';
// Saves what was changed in the video's preview page: a text into video/text.json, and the words, delivery,
// pause, loudness or reading of a spoken line into video/sound/scene.json. Only that value is replaced, so the file keeps its layout.
const fs = require('fs');
const path = require('path');
const { isDeepStrictEqual } = require('util');

const LONGEST = 300;
const STRING = '"(?:[^"\\\\]|\\\\.)*"', NUMBER = '-?[\\d.]+(?:[eE][-+]?\\d+)?';
const DELIVERY = /^(\[[^\]]*\] ?)*/; // "[warmly] " before the words is for the voice and is not shown
const NUMBERS = { pause: [0, 30], level: [-60, 0], reading: [1, 2] };
const own = (o, k) => (o && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);
const literal = (s) => JSON.stringify(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function parse(raw, name) {
  try { return JSON.parse(raw); } catch (e) { throw new Error(`${name} has a typing mistake, so nothing was saved. It is often a missing comma or quote.`); }
}
// Replaces the value found by pattern (value may be a function, as for String.replace); if that is not exactly the change wanted, writes the whole file afresh.
function replaced(raw, pattern, value, wanted) {
  const out = raw.replace(pattern, typeof value === 'function' ? value : (all, before) => before + JSON.stringify(value));
  try { if (isDeepStrictEqual(JSON.parse(out), wanted)) return out; } catch (e) { /* written afresh */ }
  return JSON.stringify(wanted, null, 2) + '\n';
}

// The words as they go into the file, in one line.
function words(value) {
  if (typeof value !== 'string') throw new Error('Only text can be saved.');
  if (value.length > LONGEST) throw new Error(`That text is too long. The most is ${LONGEST} characters.`);
  return value.replace(/[\u0000-\u001f\u2028\u2029]+/g, ' ');
}
function number(value, part) {
  const [least, most] = NUMBERS[part];
  if (typeof value !== 'number' || !(value >= least && value <= most) || (part === 'reading' && value % 1)) throw new Error(`The ${part === 'level' ? 'loudness' : part} must be a number from ${least} to ${most}.`);
  return value;
}

// One value of a line in the script. part: spoken, delivery, pause, level or reading.
function saveLine(raw, data, part, key, value) {
  const line = (data.script || []).find((l) => l.file === key);
  if (!line) throw new Error(`There is no text called "${part}/${key}".`);
  const row = `("file"\\s*:\\s*${literal(key)}(?=\\s*[,}])[^{}]*?`;
  if (NUMBERS[part]) {
    const isNew = line[part] === undefined;
    line[part] = number(value, part);
    // a value that wasn't there yet goes after the words
    return isNew ? replaced(raw, new RegExp(`${row}"text"\\s*:\\s*${STRING})`), (all) => `${all}, "${part}": ${value}`, data)
      : replaced(raw, new RegExp(`${row}"${part}"\\s*:\\s*)${NUMBER}`), value, data);
  }
  const before = DELIVERY.exec(line.text)[0];
  if (part === 'delivery') {
    const how = words(value).replace(/[[\]]/g, '').trim();
    line.text = (how ? `[${how}] ` : '') + line.text.slice(before.length);
  } else line.text = before + words(value);
  return replaced(raw, new RegExp(`${row}"text"\\s*:\\s*)${STRING}`), line.text, data);
}

// id: "captions/drop", or "spoken/04 Ana", "pause/04 Ana" and so on for a line of the script. dir: the video folder.
function save(dir, id, value) {
  const cut = String(id).indexOf('/'), part = String(id).slice(0, Math.max(0, cut)), key = String(id).slice(cut + 1);
  const script = part === 'spoken' || part === 'delivery' || own(NUMBERS, part), name = script ? 'sound/scene.json' : 'text.json', file = path.join(dir, name);
  const raw = fs.readFileSync(file, 'utf8'), data = parse(raw, name);
  if (script) { fs.writeFileSync(file, saveLine(raw, data, part, key, value)); return; }
  value = words(value);
  if (typeof own(own(data, part), key) !== 'string') throw new Error(`There is no text called "${id}".`);
  data[part][key] = value;
  fs.writeFileSync(file, replaced(raw, new RegExp(`(${literal(part)}\\s*:\\s*\\{[^{}]*?${literal(key)}\\s*:\\s*)${STRING}`), value, data));
}

module.exports = { save, parse };
