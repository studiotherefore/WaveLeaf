'use strict';
// What the preview page needs to know about the voices of the demo recording: which readings of a line
// there are, whether they still say the words of the script, and whether the sound has been made since the last change.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { isDeepStrictEqual } = require('util');
const { parse } = require('./video-text');

const FOLDERS = ['voices', 'spare']; // the first and the second reading of every line
const SOUND = /\.(mp3|wav|flac|m4a|aif|aiff)$/i;

const read = (dir) => parse(fs.readFileSync(path.join(dir, 'sound', 'scene.json'), 'utf8'), 'sound/scene.json');
const mark = (file) => crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex').slice(0, 12);
// Whether two texts need the same voice: capitals, spaces and punctuation don't matter, the delivery does.
const plain = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}[\]]+/gu, ' ').trim();

// The sound file of one reading of a line, or null
function reading(dir, folder, line) {
  const at = path.join(dir, 'sound', folder);
  const name = (fs.existsSync(at) ? fs.readdirSync(at).sort() : []).find((f) => SOUND.test(f) && f.replace(SOUND, '') === line);
  return name ? { url: `sound/${folder}/${encodeURIComponent(name)}`, mark: mark(path.join(at, name)) } : null;
}
// sound/said.json: the words each sound file says, by its fingerprint, so a file can be replaced or renamed.
const saidFile = (dir) => path.join(dir, 'sound', 'said.json');
const said = (dir) => (fs.existsSync(saidFile(dir)) ? parse(fs.readFileSync(saidFile(dir), 'utf8'), 'sound/said.json') : {});
const keep = (dir, words) => fs.writeFileSync(saidFile(dir), JSON.stringify(words, null, 2) + '\n');

// dir: the video folder. A sound file not seen before is taken to say what the script says now.
function state(dir, look) {
  const scene = read(dir), words = said(dir), lines = {}, script = [];
  let fresh = false;
  for (const l of scene.script) {
    const { text, ...rest } = l;
    if (!l.file) { script.push(rest); continue; }
    const files = FOLDERS.map((f) => reading(dir, f, l.file)), used = files[(l.reading || 1) - 1];
    lines[l.file] = files.map((f) => {
      if (!f) return null;
      if (words[f.mark] === undefined) { words[f.mark] = text; fresh = true; }
      return { url: f.url + '?' + f.mark, says: words[f.mark], old: plain(words[f.mark]) !== plain(text) };
    });
    script.push({ ...rest, reading: l.reading || 1, sound: used ? used.mark : '' });
  }
  if (fresh && !look) keep(dir, words);
  // the same as made() in sound/made.py: everything the sound depends on
  const made = { name: scene.name, scene: scene.scene, take: scene.take, people: Object.keys(scene.people).map((p) => [p, scene.people[p].track || '']), script };
  return { lines, made, ready: fs.existsSync(path.join(dir, 'out', 'soundtrack.wav')) && isDeepStrictEqual(before(dir), made) };
}
// What the present sound was made from, as written into forest.js
function before(dir) {
  try { return JSON.parse(/^var FOREST = (.*);$/m.exec(fs.readFileSync(path.join(dir, 'forest.js'), 'utf8'))[1]).made; } catch (e) { return undefined; }
}
// The reading in use says what the script says now, whatever was noted before.
function accept(dir, line) {
  const l = read(dir).script.find((s) => s.file === line), f = l && reading(dir, FOLDERS[(l.reading || 1) - 1], line);
  if (!f) throw new Error(`There is no line called "${line}" with a sound file.`);
  const words = said(dir); words[f.mark] = l.text; keep(dir, words);
}

module.exports = { state, accept };
