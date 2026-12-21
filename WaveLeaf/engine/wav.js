'use strict';
// WaveLeaf engine: WAV / Broadcast WAV / RF64 parser. Node built-ins only.
const fs = require('fs');
const path = require('path');

const FORMAT_PCM = 1;
const FORMAT_FLOAT = 3;
const FORMAT_EXTENSIBLE = 0xfffe;
const U32_MAX = 0xffffffff;

class WavError extends Error {
  constructor(message) {
    super(message);
    this.name = 'WavError';
  }
}

function readAt(fd, position, length) {
  const buf = Buffer.alloc(length);
  const n = fs.readSync(fd, buf, 0, length, position);
  return n === length ? buf : buf.subarray(0, n);
}

function cleanString(buf) {
  const zero = buf.indexOf(0);
  return (zero >= 0 ? buf.subarray(0, zero) : buf).toString('latin1').trim();
}

function parseFmt(buf) {
  if (buf.length < 16) throw new WavError('The fmt chunk is too short (' + buf.length + ' bytes).');
  const fmt = {
    tag: buf.readUInt16LE(0),
    channels: buf.readUInt16LE(2),
    sampleRate: buf.readUInt32LE(4),
    blockAlign: buf.readUInt16LE(12),
    bitsPerSample: buf.readUInt16LE(14),
    validBits: buf.readUInt16LE(14),
    channelMask: 0,
    extensible: false,
  };
  fmt.encoding = fmt.tag;
  if (fmt.tag === FORMAT_EXTENSIBLE) {
    if (buf.length < 40) throw new WavError('WAVE_FORMAT_EXTENSIBLE header is incomplete.');
    fmt.extensible = true;
    fmt.validBits = buf.readUInt16LE(18) || fmt.bitsPerSample;
    fmt.channelMask = buf.readUInt32LE(20);
    fmt.encoding = buf.readUInt16LE(24);
    const guidTail = buf.subarray(26, 40).toString('hex');
    if (guidTail !== '000000001000800000aa00389b71') {
      throw new WavError('Unsupported WAVE_FORMAT_EXTENSIBLE subformat.');
    }
  }
  if (fmt.channels < 1) throw new WavError('The file reports zero channels.');
  if (fmt.sampleRate < 1) throw new WavError('The file reports a sample rate of zero.');
  const bytes = fmt.bitsPerSample / 8;
  if (fmt.encoding === FORMAT_PCM) {
    if (![8, 16, 24, 32].includes(fmt.bitsPerSample)) {
      throw new WavError('Unsupported PCM bit depth: ' + fmt.bitsPerSample + '-bit.');
    }
  } else if (fmt.encoding === FORMAT_FLOAT) {
    if (fmt.bitsPerSample !== 32) {
      throw new WavError('Unsupported floating-point bit depth: ' + fmt.bitsPerSample + '-bit (only 32-bit float is supported).');
    }
  } else {
    throw new WavError('Unsupported audio encoding (format tag 0x' + fmt.encoding.toString(16) + '). Only PCM and 32-bit float are supported.');
  }
  fmt.bytesPerSample = bytes;
  if (fmt.blockAlign !== bytes * fmt.channels) {
    throw new WavError('Inconsistent header: block align ' + fmt.blockAlign + ' does not match ' + fmt.channels + ' channels of ' + fmt.bitsPerSample + '-bit audio.');
  }
  fmt.isFloat = fmt.encoding === FORMAT_FLOAT;
  return fmt;
}

function parseBext(buf) {
  if (buf.length < 346) return null;
  return {
    description: cleanString(buf.subarray(0, 256)),
    originator: cleanString(buf.subarray(256, 288)),
    originatorReference: cleanString(buf.subarray(288, 320)),
    originationDate: cleanString(buf.subarray(320, 330)),
    originationTime: cleanString(buf.subarray(330, 338)),
    timeReference: buf.readUInt32LE(338) + buf.readUInt32LE(342) * 4294967296,
  };
}

function decodeEntities(s) {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

function xmlTag(xml, tag) {
  const m = new RegExp('<' + tag + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + tag + '>', 'i').exec(xml);
  return m ? decodeEntities(m[1].trim()) : '';
}

function parseIxml(text) {
  const out = {
    project: xmlTag(text, 'PROJECT'),
    scene: xmlTag(text, 'SCENE'),
    take: xmlTag(text, 'TAKE'),
    tape: xmlTag(text, 'TAPE'),
    note: xmlTag(text, 'NOTE'),
    tracks: [],
  };
  const re = /<TRACK(?:\s[^>]*)?>([\s\S]*?)<\/TRACK>/gi;
  let m;
  while ((m = re.exec(text))) {
    const body = m[1];
    out.tracks.push({
      channelIndex: parseInt(xmlTag(body, 'CHANNEL_INDEX'), 10) || 0,
      interleaveIndex: parseInt(xmlTag(body, 'INTERLEAVE_INDEX'), 10) || 0,
      name: xmlTag(body, 'NAME'),
      function: xmlTag(body, 'FUNCTION'),
    });
  }
  return out;
}

// Sound Devices ("sTRK1=Boom") and Zoom ("zTRK1=Tr1") write track names into
// the bext description as key=value lines.
function bextTrackNames(description) {
  const names = {};
  const re = /(?:^|[\r\n])\s*[a-zA-Z]TRK(\d+)\s*=\s*([^\r\n]*)/g;
  let m;
  while ((m = re.exec(description))) names[parseInt(m[1], 10)] = m[2].trim();
  return names;
}

function recorderName(bext, ixmlText) {
  const hay = ((bext ? bext.originator + ' ' + bext.description : '') + ' ' + (ixmlText || '')).toLowerCase();
  const m = /mixpre-?\s?\d+\s?(?:ii|m)?|zoom\s?f\d\w*|f8n? ?pro|sound devices \w+|\b(?:8\d\d|6\d\d|scorpio)\b/.exec(hay);
  if (m) return m[0].replace(/\s+/g, ' ').trim();
  return bext && bext.originator ? bext.originator : '';
}

function buildChannels(fmt, bext, ixml) {
  const channels = [];
  const fromBext = bext ? bextTrackNames(bext.description) : {};
  const ixmlTracks = ixml ? ixml.tracks : [];
  for (let i = 0; i < fmt.channels; i++) {
    let name = '';
    let source = 'none';
    let t = ixmlTracks.find((x) => x.interleaveIndex === i + 1);
    // Some recorders omit INTERLEAVE_INDEX; fall back to list order only
    // when the list length matches the channel count.
    if (!t && ixmlTracks.length === fmt.channels && !ixmlTracks.some((x) => x.interleaveIndex)) t = ixmlTracks[i];
    if (t && t.name) {
      name = t.name;
      source = 'iXML';
    } else if (Object.keys(fromBext).length === fmt.channels) {
      const keys = Object.keys(fromBext).map(Number).sort((a, b) => a - b);
      if (fromBext[keys[i]]) {
        name = fromBext[keys[i]];
        source = 'bext';
      }
    }
    channels.push({ index: i + 1, name: name || 'Ch ' + (i + 1), metadataName: name, nameSource: source });
  }
  return channels;
}

// Adjacent channels whose names differ only by a trailing L/R marker.
function suggestPairs(channels) {
  const pairs = [];
  const split = (n) => /^(.*?)[\s_.\-]*(l|r|left|right)$/i.exec(n.trim());
  for (let i = 0; i + 1 < channels.length; i++) {
    const a = channels[i];
    const b = channels[i + 1];
    if (!a.metadataName || !b.metadataName) continue;
    const ma = split(a.metadataName);
    const mb = split(b.metadataName);
    if (!ma || !mb) continue;
    if (ma[1].toLowerCase() !== mb[1].toLowerCase()) continue;
    if (ma[2][0].toLowerCase() !== 'l' || mb[2][0].toLowerCase() !== 'r') continue;
    pairs.push({ left: a.index, right: b.index, name: ma[1].trim() || 'Stereo' });
    i++;
  }
  return pairs;
}

function inspect(filePath) {
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
  } catch (e) {
    throw new WavError('Cannot open file: ' + e.message);
  }
  try {
    const fileSize = fs.fstatSync(fd).size;
    const head = readAt(fd, 0, 12);
    if (head.length < 12) throw new WavError('The file is too small to be a WAV file.');
    const container = head.toString('latin1', 0, 4);
    if (!['RIFF', 'RF64', 'BW64'].includes(container) || head.toString('latin1', 8, 12) !== 'WAVE') {
      throw new WavError('Not a WAV file (missing RIFF/WAVE header).');
    }
    const warnings = [];
    const chunks = [];
    let fmt = null;
    let bext = null;
    let bextRaw = null;
    let ixmlText = '';
    let ds64 = null;
    let data = null;
    let pos = 12;
    while (pos + 8 <= fileSize) {
      const h = readAt(fd, pos, 8);
      const id = h.toString('latin1', 0, 4);
      let size = h.readUInt32LE(4);
      const body = pos + 8;
      if (id === 'ds64') {
        const b = readAt(fd, body, Math.min(size, 28));
        if (b.length >= 24) {
          ds64 = {
            riffSize: b.readUInt32LE(0) + b.readUInt32LE(4) * 4294967296,
            dataSize: b.readUInt32LE(8) + b.readUInt32LE(12) * 4294967296,
          };
        }
      } else if (id === 'fmt ') {
        fmt = parseFmt(readAt(fd, body, Math.min(size, 64)));
      } else if (id === 'bext') {
        bextRaw = readAt(fd, body, Math.min(size, 1024 * 1024));
        bext = parseBext(bextRaw);
      } else if (id === 'iXML') {
        ixmlText = readAt(fd, body, Math.min(size, 4 * 1024 * 1024)).toString('utf8');
      } else if (id === 'data') {
        if (size === U32_MAX && ds64) size = ds64.dataSize;
        const available = fileSize - body;
        if (size === 0 || size === U32_MAX) {
          // Recorder never finalised the header; audio runs to end of file.
          if (available > 0) warnings.push('The data chunk length was not finalised; using everything up to the end of the file.');
          size = available;
        } else if (size > available) {
          warnings.push('The file is truncated: the header promises ' + size + ' bytes of audio but only ' + available + ' are present.');
          size = available;
        }
        if (!data) data = { offset: body, size };
      }
      chunks.push({ id, offset: body, size });
      const next = body + size + (size % 2);
      if (next <= pos) break;
      pos = next;
    }
    if (!fmt) throw new WavError('Malformed WAV: no fmt chunk found.');
    if (!data) throw new WavError('Malformed WAV: no data chunk found.');
    const whole = data.size - (data.size % fmt.blockAlign);
    if (whole !== data.size) warnings.push('The audio data ends mid-frame; the incomplete last frame is ignored.');
    data.size = whole;
    const frames = whole / fmt.blockAlign;
    if (frames === 0) throw new WavError('The file contains no audio.');
    const ixml = ixmlText ? parseIxml(ixmlText) : null;
    const channels = buildChannels(fmt, bext, ixml);
    return {
      path: path.resolve(filePath),
      fileName: path.basename(filePath),
      fileSize,
      container,
      format: fmt,
      data,
      frames,
      duration: frames / fmt.sampleRate,
      bext,
      bextRaw,
      ixml,
      recorder: recorderName(bext, ixmlText),
      channels,
      suggestedPairs: suggestPairs(channels),
      chunks,
      warnings,
    };
  } finally {
    fs.closeSync(fd);
  }
}

module.exports = { inspect, WavError, FORMAT_PCM, FORMAT_FLOAT };
