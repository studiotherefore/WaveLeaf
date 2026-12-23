#!/usr/bin/env python3
"""Build the demo recording for the introduction video.

    python3 video/sound/make-scene.py

Reads scene.json (the script, voices, pauses and levels), voices/ and spare/ (the
first and second reading of every line) and sounds/. Mixes them into one multichannel WAV, the way a field
recorder would have heard the scene, with the track names in the metadata, and a
stereo mix for listening. Both go to video/out/ (ignored by git).
README.md says how to change things. Needs ffmpeg, numpy and scipy.
"""
import json
import os
import struct
import subprocess
from xml.sax.saxutils import escape
import numpy as np
from scipy.signal import butter, fftconvolve, sosfilt
from made import files, folder as folder_of, made

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', 'out')
SR = 48000
def load(folder, name, channels):
    found = files(HERE, folder, name)
    if not found:
        raise SystemExit('No sound file "%s" in %s/.' % (name, folder))
    if len(found) > 1:
        raise SystemExit('Two sound files for "%s" in %s/. Keep one: %s'
                         % (name, folder, ', '.join(os.path.basename(f) for f in found)))
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', found[0], '-f', 'f32le', '-ar', str(SR),
                          '-ac', str(channels), '-'], check=True, capture_output=True).stdout
    return np.frombuffer(raw, '<f4').reshape(-1, channels).T.astype(np.float64)


def db(x):
    return 10 ** (x / 20)


def filt(x, kind, hz, order=2):
    return sosfilt(butter(order, hz, kind, fs=SR, output='sos'), x)


def fade(x, a=0.02, b=0.04):
    x = x.copy()
    na, nb = int(a * SR), int(b * SR)
    x[..., :na] *= np.sin(np.linspace(0, np.pi / 2, na)) ** 2
    x[..., -nb:] *= np.cos(np.linspace(0, np.pi / 2, nb)) ** 2
    return x


def put(track, x, at):
    """Add x to the track from second `at`, which may lie before the start."""
    i = int(round(at * SR))
    if i < 0:
        x, i = x[-i:], 0
    n = max(0, min(len(x), len(track) - i))
    track[i:i + n] += x[:n]


def line(entry):
    """One spoken line without the silence around it, at the level the script asks for.
    Returns the sound, and how many seconds of it come before the first word."""
    x = filt(load(folder_of(entry), entry['file'], 1)[0], 'highpass', 85, 4)
    e = np.sqrt((x[:len(x) // 480 * 480].reshape(-1, 480) ** 2).mean(1))
    loud = np.where(e > e.max() * db(-42))[0]
    a, b = loud[0] * 480, (loud[-1] + 1) * 480
    before = min(a, int(0.08 * SR))
    y = fade(x[a - before:b + int(0.12 * SR)])
    blocks = np.sort((y[:len(y) // 2400 * 2400].reshape(-1, 2400) ** 2).mean(1))
    return y * db(entry['level']) / np.sqrt(blocks[len(blocks) // 2:].mean()), before / SR, (b - a) / SR


def clock(t):
    return '%d:%04.1f' % (int(t // 60), t % 60)


# ---- the scene: everything follows the line before it, by its pause ----------------
with open(os.path.join(HERE, 'scene.json'), encoding='utf-8') as f:
    try:
        SCENE = json.load(f)
    except json.JSONDecodeError as e:
        raise SystemExit('scene.json has a typing mistake at or just before line %d '
                         '(often a missing comma or quote).' % e.lineno)
PEOPLE = SCENE['people']
WEARERS = [p for p in PEOPLE if PEOPLE[p].get('track')]
CREW = [p for p in PEOPLE if not PEOPLE[p].get('track')]
TRACKS = ['Boom'] + [PEOPLE[p]['track'] for p in WEARERS] + ['Room L', 'Room R']
GUST = 12.5      # seconds into sounds/wind where its gust is strongest
CROSS = 7.0      # seconds in which the birds and the wind take over from each other

steps_in = filt(load('sounds', 'footsteps', 2), 'highpass', 70)
steps_in = fade(steps_in / abs(steps_in).max(), 0.1, 0.8)
jacket_in = filt(load('sounds', 'jacket', 1)[0], 'highpass', 120)
jacket_in = fade(jacket_in / abs(jacket_in).max(), 0.1, 0.3)

now, spoken, walks, rustles, gust, span, times = 0.0, [], [], [], None, {}, []
for entry in SCENE['script']:
    now += entry['pause']
    if entry.get('sound') == 'footsteps':
        walks.append(now)
        now += steps_in.shape[1] / SR
        continue
    if 'file' not in entry:     # nobody speaks: the leaves, for as long as the pause
        if entry.get('range') == 'end':
            span['to'] = now + 0.4
        continue
    who = entry['file'].split(' ', 1)[1]
    if who not in PEOPLE:
        raise SystemExit('"%s": there is nobody called %s under "people".' % (entry['file'], who))
    y, before, length = line(entry)
    spoken.append((who, y, now - before))
    if entry.get('with') == 'jacket':
        rustles.append((who, now - 0.5))
    print('%s  %-9s %s' % (clock(now), entry['file'], entry['text']))
    if entry.get('range') == 'start':
        span['from'] = now - 0.4
    times.append({'file': entry['file'], 'text': entry['text'], 'from': round(now, 3), 'to': round(now + length, 3), 'track': PEOPLE[who].get('track', ''),
                  'video': entry.get('video', '')})
    now += length
    if entry.get('range') == 'end':
        span['to'] = now + 0.4
    if entry.get('then') == 'wind':
        gust = now + 1.5
N = int((now + 1.9) * SR)
print('%s  end' % clock(N / SR))
if len(span) == 2:
    print('Range for the video: %s to %s' % (clock(span['from']), clock(span['to'])))

voice = {p: np.zeros(N) for p in PEOPLE}
rustle = {p: np.zeros(N) for p in PEOPLE}
steps, forest = np.zeros((2, N)), np.zeros((2, N))
for who, y, at in spoken:
    put(voice[who], y, at)
for who, at in rustles:
    put(rustle[who], jacket_in, at)
birds, wind = (filt(load('sounds', n, 2), 'highpass', 90) for n in ('birds', 'wind'))
birds, wind = (fade(x / np.sqrt((x ** 2).mean()), CROSS, CROSS) for x in (birds, wind))
long_b, long_w = birds.shape[1] / SR, wind.shape[1] / SR
layers = []
at = gust - GUST if gust is not None else 0.0
if gust is not None:
    layers.append((wind, at))
back, ahead = at + CROSS - long_b, at + (long_w - CROSS if gust is not None else 0)
while back + long_b > CROSS and at > 0:
    layers.append((birds, back))
    back -= long_b - CROSS
while ahead < N / SR:
    layers.append((birds, ahead))
    ahead += long_b - CROSS
for c in (0, 1):
    for t in walks:
        put(steps[c], steps_in[c], t)
    for x, t in layers:
        put(forest[c], x[c], t)

# ---- the microphones ---------------------------------------------------------
rng = np.random.default_rng(4)


def far(x, metres, level, top, blur, seed):
    """A voice from some way off: later, duller, and scattered by the trees."""
    n = int(0.35 * SR)
    r = np.random.default_rng(seed)
    tail = r.standard_normal(n) * np.exp(-np.arange(n) / (0.07 * SR))
    tail = filt(tail, 'lowpass', 3500)
    tail *= blur / np.sqrt((tail ** 2).sum())
    tail[0] += 1
    y = filt(fftconvolve(x, tail)[:N], 'lowpass', top)
    d = int(metres / 343 * SR)
    return np.concatenate([np.zeros(d), y])[:N] * db(level)


def hiss(level):
    return rng.standard_normal(N) * db(level)


fl, fr = forest
crew = sum((voice[p] for p in CREW), np.zeros(N))
rustling = sum(rustle.values())
boom = (sum(far(voice[p], 0.8 + 0.1 * i, -7, 15000, 0.05, 1 + i) for i, p in enumerate(WEARERS))
        + far(crew, 2.5, -13, 9000, 0.15, 3) + far(rustling, 0.8, -31, 12000, 0.03, 4)
        + steps.mean(0) * db(-13) + (fl + fr) * 0.7 * db(-49) + hiss(-78))
lavs = []
for i, p in enumerate(WEARERS):
    others = sum((voice[q] for q in WEARERS if q != p), np.zeros(N))
    lavs.append(filt(voice[p], 'lowpass', 13000) * db(-4) + far(others, 1.6, -25, 6000, 0.1, 20 + i)
                + far(crew, 4 + 0.3 * i, -33, 5000, 0.2, 40 + i) + rustle[p] * db(-10)
                + far(rustling - rustle[p], 1.6, -42, 5000, 0.1, 60 + i)
                + filt(steps[i % 2], 'lowpass', 5000) * db(-25)
                + filt(forest[i % 2], 'lowpass', 6000) * db(-57) + hiss(-74))
room = [forest[c] * db(-44) + steps[c] * db(-11)
        + sum(far(voice[p], 6 + 0.3 * i + 0.1 * (c if i % 2 == 0 else -c),
                  -21.5 + (1.5 if i % 2 == c else 0), 5000, 0.35, 80 + 2 * i + c)
              for i, p in enumerate(WEARERS))
        + far(crew, 3.5, -22, 7000, 0.3, 14 + c) + hiss(-80) for c in (0, 1)]
channels = np.stack([boom] + lavs + room)


# ---- the files -----------------------------------------------------------------
def chunk(name, body):
    return name + struct.pack('<I', len(body)) + body + (b'\0' if len(body) % 2 else b'')


def write_wav(path, x, extra=b''):
    n = len(x)
    x = np.round(np.clip(x, -0.99, 0.99) * 8388607).astype('<i4').T.reshape(-1)
    data = x.view(np.uint8).reshape(-1, 4)[:, :3].tobytes()
    fmt = struct.pack('<HHIIHH', 1, n, SR, SR * n * 3, n * 3, 24)
    body = b'WAVE' + chunk(b'fmt ', fmt) + extra + chunk(b'data', data)
    with open(path, 'wb') as f:
        f.write(b'RIFF' + struct.pack('<I', len(body)) + body)


tracks = ''.join('<TRACK><CHANNEL_INDEX>%d</CHANNEL_INDEX><INTERLEAVE_INDEX>%d</INTERLEAVE_INDEX>'
                 '<NAME>%s</NAME></TRACK>' % (i + 1, i + 1, escape(t)) for i, t in enumerate(TRACKS))
ixml = ('<?xml version="1.0" encoding="UTF-8"?><BWFXML><IXML_VERSION>1.61</IXML_VERSION>'
        '<PROJECT>WaveLeaf demo</PROJECT><SCENE>%s</SCENE><TAKE>%s</TAKE>'
        '<TRACK_LIST><TRACK_COUNT>%d</TRACK_COUNT>%s</TRACK_LIST></BWFXML>'
        % (escape(SCENE['scene']), escape(SCENE['take']), len(TRACKS), tracks))
os.makedirs(OUT, exist_ok=True)
write_wav(os.path.join(OUT, SCENE['name'] + '.wav'), channels, chunk(b'iXML', ixml.encode()))

# When everything happens, for the video (tools/build-video-sound.js).
with open(os.path.join(OUT, 'scene-times.json'), 'w', encoding='utf-8') as f:
    json.dump({'file': SCENE['name'] + '.wav', 'made': made(HERE, SCENE), 'lines': times, 'range': {'start': round(span.get('from', 0), 1), 'end': round(span.get('to', N / SR), 1)}}, f, indent=1)

# A plain mix to listen to: close microphones up while their owner speaks, room under it.
def gate(x):
    env = np.sqrt(np.maximum(filt(x ** 2, 'lowpass', 3, 1), 0))
    return np.clip(env / max(env.max() * 0.08, 1e-9), 0, 1)


mid = sum(x * gate(voice[p]) for p, x in zip(WEARERS, lavs)) * 0.85 + boom * 0.35
mix = np.stack([mid + room[0] * 1.3, mid + room[1] * 1.3])
mix = np.tanh(mix * db(3))
edge = int(0.3 * SR)
mix[:, :edge] *= np.linspace(0, 1, edge)
mix[:, -edge:] *= np.linspace(1, 0, edge)
write_wav(os.path.join(OUT, 'forest-listening-mix.wav'), mix)
subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', os.path.join(OUT, 'forest-listening-mix.wav'),
                '-c:a', 'aac', '-b:a', '256k', os.path.join(OUT, 'forest-listening-mix.m4a')], check=True)

for t, x in list(zip(TRACKS, channels)) + [('Mix L', mix[0])]:
    print('%-8s highest %6.1f dB, average %6.1f dB' % (t, 20 * np.log10(abs(x).max()), 10 * np.log10((x ** 2).mean())))
