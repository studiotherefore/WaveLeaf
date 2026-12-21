'use strict';
// Generates the WaveLeaf icon: a leaf whose outline is the envelope of a waveform.
// Run: node tools/build-icon.js   (writes assets/icon/WaveLeaf.svg; see the README for PNG and .icns export)
const fs = require('fs');
const path = require('path');

const SIZE = 1024;
const BARS = 11;
const AXIS = 540;      // length of the leaf along its midrib
const HALF = 196;      // greatest half-width of the leaf
const BAR_W = 31;
const fmt = (n) => Number(n.toFixed(1));

// Half-width of the leaf at position t (0 = base, 1 = tip): round base, pointed tip.
function profile(t) {
  return Math.pow(Math.sin(Math.PI * Math.pow(t, 0.72)), 0.9);
}

// Small fixed variation so the bars read as audio rather than a smooth shape.
const WOBBLE = [0.04, -0.06, 0.05, -0.04, 0.07, -0.07, 0.05, -0.05, 0.06, -0.04, 0];

let bars = '';
for (let i = 0; i < BARS; i++) {
  const t = (i + 0.5) / BARS;
  const h = Math.max(BAR_W / 2, HALF * profile(t) * (1 + WOBBLE[i]));
  const x = -AXIS / 2 + t * AXIS;
  bars += `    <rect x="${fmt(x - BAR_W / 2)}" y="${fmt(-h)}" width="${BAR_W}" height="${fmt(h * 2)}" rx="${BAR_W / 2}"/>\n`;
}

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SIZE} ${SIZE}" width="${SIZE}" height="${SIZE}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#3a3d3b"/>
      <stop offset="1" stop-color="#1c1e1d"/>
    </linearGradient>
    <linearGradient id="leaf" gradientUnits="userSpaceOnUse" x1="${-AXIS / 2}" y1="0" x2="${AXIS / 2}" y2="0">
      <stop offset="0" stop-color="#5fae6e"/>
      <stop offset="1" stop-color="#c3e88d"/>
    </linearGradient>
    <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%">
      <feDropShadow dx="0" dy="12" stdDeviation="18" flood-color="#000" flood-opacity="0.35"/>
    </filter>
    <filter id="lift" x="-20%" y="-20%" width="140%" height="140%">
      <feDropShadow dx="0" dy="6" stdDeviation="8" flood-color="#000" flood-opacity="0.3"/>
    </filter>
  </defs>
  <rect x="100" y="100" width="824" height="824" rx="186" fill="url(#bg)" filter="url(#shadow)"/>
  <rect x="101.5" y="101.5" width="821" height="821" rx="184.5" fill="none" stroke="#fff" stroke-opacity="0.08" stroke-width="3"/>
  <g transform="translate(532 492) rotate(-45)" filter="url(#lift)">
    <g fill="url(#leaf)">
${bars}    </g>
    <path d="M${-AXIS / 2 - 6} 0H${AXIS / 2 - 96}" stroke="#262827" stroke-width="13" stroke-linecap="round"/>
    <path d="M${-AXIS / 2 - 92} 0H${-AXIS / 2 - 34}" stroke="#5fae6e" stroke-width="22" stroke-linecap="round"/>
  </g>
</svg>
`;

const out = path.join(__dirname, '..', 'assets', 'icon');
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'WaveLeaf.svg'), svg);
console.log('Wrote assets/icon/WaveLeaf.svg');
