'use strict';
// Renders the video to video/out/waveleaf.mp4, with sound, or single scenes from video/scenes.js.
// Run: node tools/render-video.js [scene ...] [--width 1920] [--fps 60] [--from seconds] [--to seconds] [--jobs 4]
//      node tools/render-video.js --preview    plays the scenes in a browser, without rendering, and changes the texts and the script
// Needs Google Chrome, ffmpeg and Ableton Live 12 (for the font of its interface).
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn, spawnSync } = require('child_process');
const { save } = require('./video-text');
const { state, accept } = require('./video-script');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'video', 'out');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const TYPES = { '.html': 'text/html', '.json': 'application/json', '.js': 'text/javascript', '.woff2': 'font/woff2', '.otf': 'font/otf', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.flac': 'audio/flac' };
const args = process.argv.slice(2);
function option(name, fallback) {
  const i = args.indexOf('--' + name);
  return i < 0 ? fallback : Number(args.splice(i, 2)[1]);
}
const preview = args.includes('--preview');
const width = option('width', 1920);
const fps = option('fps', 60);
const first = option('from', 0);
const last = option('to', Infinity);
const jobs = option('jobs', 4);
const height = width * 9 / 16;
if (!(width > 0 && fps > 0 && jobs > 0) || height % 2) throw new Error('The width must give an even height, for example 1280, 1920 or 3840.');

function liveFont() {
  const apps = fs.readdirSync('/Applications').filter((a) => /^Ableton Live 12.*\.app$/.test(a));
  return apps.map((a) => path.join('/Applications', a, 'Contents/App-Resources/Max/Max.app/Contents/Resources/C74/fonts/AbletonSans-Medium.otf')).find((f) => fs.existsSync(f));
}
const font = liveFont();
if (!font) console.warn('Ableton Live 12 was not found: the interface will be drawn in another font.');

// Serves the page, the device's own code and the font to this computer only.
function serveFile(req, res) {
  const name = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const file = name === '/ableton-sans.otf' ? font : /^\/(video\/[\w ./-]+|WaveLeaf\/waveleaf\.(ui|logic|draw)\.js)$/.test(name) && !name.includes('..') ? path.join(ROOT, name) : null;
  if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404).end(); return; }
  const size = fs.statSync(file).size, range = /^bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
  const head = { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store', 'Accept-Ranges': 'bytes' };
  const a = range ? Number(range[1]) : 0, b = range && range[2] ? Math.min(size - 1, Number(range[2])) : size - 1;
  if (range) head['Content-Range'] = `bytes ${a}-${b}/${size}`;
  res.writeHead(range ? 206 : 200, { ...head, 'Content-Length': b - a + 1 });
  fs.createReadStream(file, { start: a, end: b }).pipe(res);
}

// Makes the demo recording and the soundtrack again, as in steps 1 and 2 of video/README.md.
let making = null;
function makeSound() {
  const run = (command, file) => new Promise((resolve, reject) => {
    const p = spawn(command, [path.join(ROOT, file)], { cwd: ROOT, stdio: ['ignore', 'ignore', 'pipe'] });
    let said = '';
    p.stderr.on('data', (d) => { said += d; });
    p.on('error', reject);
    p.on('close', (code) => (code ? reject(new Error((/^\w*Error: (.+)$/m.exec(said) || [0, said.trim().split('\n').pop() || 'The sound could not be made.'])[1])) : resolve()));
  });
  making = making || run('python3', 'video/sound/make-scene.py').then(() => run(process.execPath, 'tools/build-video-sound.js')).finally(() => { making = null; });
  return making;
}

// Carries out what was changed in the preview page. Only that page may: other websites open in the browser can reach this computer too.
function change(req, res) {
  const answer = (code, message) => res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8' }).end(message);
  const host = req.headers.host || '';
  if (!/^(127\.0\.0\.1|localhost):\d+$/.test(host) || req.headers.origin !== 'http://' + host) return answer(403, 'Only the preview page can save.');
  const video = path.join(ROOT, 'video');
  const does = { '/text': (b) => save(video, b.id, b.value), '/said': (b) => accept(video, b.line), '/sound': makeSound }[req.url];
  if (!does) return answer(404, 'Not found.');
  let body = '';
  req.setEncoding('utf8');
  req.on('data', (d) => { body += d; if (body.length > 10000) req.destroy(); });
  req.on('end', async () => {
    try {
      await does(JSON.parse(body));
      answer(200, 'Saved');
    } catch (e) { answer(400, e.message); }
  });
}

const stops = new Set(); // ends each render that is under way
// Renders the frames from..to of a scene to a video file without sound.
function render(scene, from, to, file) {
  return new Promise((resolve, reject) => {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'waveleaf-video-'));
    const ffmpeg = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-r', String(fps), '-i', 'pipe:0',
      '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709', '-c:v', 'libx264', '-preset', 'medium', '-crf', '15',
      file], { stdio: ['pipe', 'inherit', 'inherit'] });
    let chrome;
    let failed;
    const idle = setTimeout(() => finish(new Error('No frame arrived for 30 seconds.')), 30000);
    const stop = () => finish(new Error('Stopped.'));
    stops.add(stop);
    function finish(error) {
      stops.delete(stop);
      clearTimeout(idle);
      if (chrome) chrome.kill();
      server.close();
      server.closeAllConnections();
      failed = failed || error;
      if (error) ffmpeg.kill('SIGKILL'); else ffmpeg.stdin.end();
    }
    const server = http.createServer((req, res) => {
      if (req.method !== 'POST') { serveFile(req, res); return; }
      const parts = [];
      req.on('data', (d) => parts.push(d));
      req.on('end', () => {
        idle.refresh();
        const body = Buffer.concat(parts);
        if (req.url === '/frame') { ffmpeg.stdin.write(body, () => res.end()); return; }
        res.end();
        finish(req.url === '/done' ? null : new Error(body.toString()));
      });
    });
    ffmpeg.on('error', finish);
    ffmpeg.stdin.on('error', () => {}); // reported by the exit code
    ffmpeg.on('close', async (code) => {
      // Chrome writes to its profile until it has really ended
      if (chrome && chrome.exitCode === null && chrome.signalCode === null) await new Promise((ok) => { chrome.once('exit', ok); setTimeout(() => chrome.kill('SIGKILL'), 3000).unref(); });
      try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch (e) { /* only a temporary folder */ }
      if (failed || code) reject(failed || new Error('ffmpeg stopped with code ' + code));
      else resolve();
    });
    server.listen(0, '127.0.0.1', () => {
      chrome = spawn(CHROME, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-background-timer-throttling', '--user-data-dir=' + profile,
        `http://127.0.0.1:${server.address().port}/video/index.html?render=${scene}&width=${width}&fps=${fps}&from=${from}&to=${to}`], { stdio: 'ignore' });
      chrome.on('error', finish);
    });
  });
}

// Splits a scene into parts, renders them side by side and joins them, with the sound if it has any.
async function make(name, scene) {
  const from = Math.round(first * fps), to = Math.round(Math.min(last, scene.len) * fps), n = Math.max(1, Math.min(jobs, Math.ceil((to - from) / 60)));
  const parts = [...Array(n)].map((_, i) => ({ from: from + Math.round((to - from) * i / n), to: from + Math.round((to - from) * (i + 1) / n), file: path.join(OUT, `.${name}-${i}.mp4`) }));
  const list = path.join(OUT, `.${name}.txt`), file = path.join(OUT, name + '.mp4'), sound = scene.sound && path.join(OUT, scene.sound);
  try {
    let fault;
    // if one part fails, the others are stopped too, and nothing is left running
    await Promise.all(parts.map((p) => render(name, p.from, p.to, p.file).catch((e) => { fault = fault || e; stops.forEach((stop) => stop()); })));
    if (fault) throw fault;
    fs.writeFileSync(list, parts.map((p) => `file '${path.basename(p.file)}'\n`).join(''));
    const audio = sound && fs.existsSync(sound) ? ['-ss', String(from / fps), '-t', String((to - from) / fps), '-i', sound, '-map', '0:v', '-map', '1:a', '-c:a', 'aac', '-b:a', '256k'] : [];
    if (sound && !audio.length) console.warn('No soundtrack yet: run node tools/build-video-sound.js. This video is silent.');
    const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, ...audio, '-c:v', 'copy', '-movflags', '+faststart', file], { stdio: 'inherit' });
    if (r.status) throw new Error('ffmpeg could not join the parts.');
  } finally {
    [...parts.map((p) => p.file), list].forEach((f) => fs.rmSync(f, { force: true }));
  }
  console.log(`Wrote ${path.relative(process.cwd(), file)} (${width}x${height}, ${((to - from) / fps).toFixed(1)} s, ${fps} frames a second)`);
}

// The scenes and their lengths, read from the page's own files.
function scenes() {
  const read = (f) => fs.readFileSync(path.join(ROOT, 'video', f), 'utf8');
  const cut = new Function(read('forest.js') + read('timeline.js') + 'return CUT;')();
  return new Function('CUT', 'whole', 'opening', 'ending', 'var SCENES' + read('scenes.js').split('var SCENES')[1] + 'return SCENES;')(cut);
}

// The words on the screen. A typing mistake is reported here, with its place, before anything is rendered.
function checkText() {
  const text = fs.readFileSync(path.join(ROOT, 'video', 'text.json'), 'utf8');
  let words;
  try {
    words = JSON.parse(text);
  } catch (e) {
    const at = /position (\d+)/.exec(e.message);
    const line = at ? text.slice(0, Number(at[1])).split('\n').length : 0;
    throw new Error(`video/text.json has a typing mistake${line ? ` at or just before line ${line}` : ''} (often a missing comma or quote).`);
  }
  // every name the scenes ask for has to be there
  const read = (f) => fs.readFileSync(path.join(ROOT, 'video', f), 'utf8');
  const wanted = [...read('features.js').matchAll(/ caption\(g, t, .*, '([^']+)'\);/g)].map((m) => ['captions', m[1]])
    .concat([...read('scenes.js').matchAll(/ small\(g, '([^']+)'/g)].map((m) => ['end card', m[1]]));
  for (const [part, key] of wanted) {
    if (typeof (words[part] || {})[key] !== 'string') throw new Error(`video/text.json has no "${key}" under "${part}". Change only the text on the right, and use "" for no text.`);
  }
}

(async () => {
  checkText();
  if (preview) {
    const voices = (req, res) => {
      let code = 200, answer;
      try { answer = JSON.stringify(state(path.join(ROOT, 'video'))); } catch (e) { code = 400; answer = e.message; }
      res.writeHead(code, { 'Content-Type': (code === 200 ? 'application/json' : 'text/plain') + '; charset=utf-8', 'Cache-Control': 'no-store' }).end(answer);
    };
    const server = http.createServer((req, res) => (req.method === 'POST' ? change : req.url === '/script' ? voices : serveFile)(req, res)).listen(Number(process.env.PORT) || 8766, '127.0.0.1', () => console.log(`Open http://127.0.0.1:${server.address().port}/video/index.html (Ctrl+C stops)`));
    return;
  }
  const all = scenes(), wanted = args.length ? args : ['waveleaf'];
  const unknown = wanted.filter((s) => !all[s]);
  if (unknown.length) throw new Error(`No scene called ${unknown.join(', ')}. There are: ${Object.keys(all).join(', ')}`);
  fs.mkdirSync(OUT, { recursive: true });
  for (const name of wanted) await make(name, all[name]);
})().catch((e) => { console.error(e.message); process.exit(1); });
