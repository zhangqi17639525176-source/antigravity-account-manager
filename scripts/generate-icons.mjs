import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const BUILD_DIR = path.resolve(process.cwd(), 'build');
fs.mkdirSync(BUILD_DIR, { recursive: true });

// 1. Write crisp vector SVG icon (Obsidian Slate + Sky-Teal Gravity Ring + Warm Amber Core)
const ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#141923"/>
      <stop offset="100%" stop-color="#0B0F17"/>
    </linearGradient>
    <linearGradient id="ring" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#38BDF8"/>
      <stop offset="55%" stop-color="#14B8A6"/>
      <stop offset="100%" stop-color="#10B981"/>
    </linearGradient>
    <linearGradient id="core" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#F8FAFC"/>
      <stop offset="100%" stop-color="#CBD5E1"/>
    </linearGradient>
  </defs>
  <rect x="24" y="24" width="464" height="464" rx="112" fill="url(#bg)"/>
  <rect x="30" y="30" width="452" height="452" rx="106" fill="none" stroke="#263143" stroke-width="4"/>
  <!-- Outer telemetry arc -->
  <circle cx="256" cy="256" r="154" fill="none" stroke="#1E293B" stroke-width="26"/>
  <path d="M 256 102 A 154 154 0 1 1 118 324" fill="none" stroke="url(#ring)" stroke-width="26" stroke-linecap="round"/>
  <!-- Inner anti-gravity chevron / deck emblem -->
  <path d="M 256 168 L 326 310 L 288 310 L 256 242 L 224 310 L 186 310 Z" fill="url(#core)"/>
  <circle cx="256" cy="322" r="18" fill="#14B8A6"/>
  <!-- Orbit satellite indicator -->
  <circle cx="118" cy="324" r="20" fill="#F59E0B"/>
</svg>
`;
fs.writeFileSync(path.join(BUILD_DIR, 'icon.svg'), ICON_SVG, 'utf8');

// 2. Pure-Node RGBA rasterizer to produce sharp anti-aliased PNGs (zero native deps)
function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function mixRgba(dst, src) {
  const sa = src[3] / 255;
  if (sa <= 0) return dst;
  const da = dst[3] / 255;
  const outA = sa + da * (1 - sa);
  if (outA <= 0) return [0, 0, 0, 0];
  return [
    Math.round((src[0] * sa + dst[0] * da * (1 - sa)) / outA),
    Math.round((src[1] * sa + dst[1] * da * (1 - sa)) / outA),
    Math.round((src[2] * sa + dst[2] * da * (1 - sa)) / outA),
    Math.round(outA * 255),
  ];
}

function sdRoundedBox(px, py, bx, by, r) {
  const qx = Math.abs(px) - bx + r;
  const qy = Math.abs(py) - by + r;
  return (
    Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) +
    Math.min(Math.max(qx, qy), 0) -
    r
  );
}

function sdSegment(px, py, ax, ay, bx, by) {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const h = clamp((pax * bax + pay * bay) / (bax * bax + bay * bay), 0, 1);
  return Math.hypot(pax - bax * h, pay - bay * h);
}

function sampleIconPixel(nx, ny) {
  // Coordinates mapped to [-1, 1] centered at (0, 0), matching 512x512 viewBox
  const px = nx * 256;
  const py = ny * 256;

  let color = [0, 0, 0, 0];

  // Rounded square background
  const dBox = sdRoundedBox(px, py, 232, 232, 110);
  if (dBox < 1.5) {
    const cov = clamp(0.5 - dBox * 0.5, 0, 1);
    const t = clamp((nx + ny + 2) / 4, 0, 1);
    const bg = [
      Math.round(lerp(20, 11, t)),
      Math.round(lerp(25, 15, t)),
      Math.round(lerp(35, 23, t)),
      Math.round(cov * 255),
    ];
    color = mixRgba(color, bg);

    // Subtle crisp inner bezel border
    const borderDist = Math.abs(dBox + 6) - 2.2;
    if (borderDist < 1.5) {
      const bCov = clamp(0.5 - borderDist * 0.5, 0, 1) * cov;
      color = mixRgba(color, [45, 58, 78, Math.round(bCov * 255)]);
    }
  }

  // Outer telemetry ring track (r = 154, half-width = 13)
  const r = Math.hypot(px, py);
  const dTrack = Math.abs(r - 154) - 13;
  if (dTrack < 1.5) {
    const cov = clamp(0.5 - dTrack * 0.5, 0, 1);
    color = mixRgba(color, [30, 41, 59, Math.round(cov * 255)]);
  }

  // Active telemetry arc from -90 deg clockwise to ~154 deg (~68% sweep)
  let angle = Math.atan2(py, px); // -PI..PI, top is -PI/2
  let rel = angle - -Math.PI / 2;
  if (rel < 0) rel += Math.PI * 2;
  const sweep = Math.PI * 1.36; // ~245 deg
  const capStart = Math.hypot(px - 0, py + 154) - 13;
  const endX = Math.cos(-Math.PI / 2 + sweep) * 154;
  const endY = Math.sin(-Math.PI / 2 + sweep) * 154;
  const capEnd = Math.hypot(px - endX, py - endY) - 13;
  const dArc = rel <= sweep ? Math.abs(r - 154) - 13 : Math.min(capStart, capEnd);
  if (dArc < 1.5) {
    const cov = clamp(0.5 - dArc * 0.5, 0, 1);
    const gt =
      rel <= sweep
        ? clamp(rel / sweep, 0, 1)
        : capStart <= capEnd
          ? 0
          : 1;
    const arcColor = [
      Math.round(lerp(56, 16, gt)),
      Math.round(lerp(189, 185, gt)),
      Math.round(lerp(248, 129, gt)),
      Math.round(cov * 255),
    ];
    color = mixRgba(color, arcColor);
  }

  // Central Antigravity "A" chevron (two clean legs with rounded bevel)
  const dLeft = sdSegment(px, py, 0, -76, -56, 48) - 16;
  const dRight = sdSegment(px, py, 0, -76, 56, 48) - 16;
  const dChevron = Math.min(dLeft, dRight);
  if (dChevron < 1.5) {
    const cov = clamp(0.5 - dChevron * 0.5, 0, 1);
    const ct = clamp((py + 80) / 140, 0, 1);
    color = mixRgba(color, [
      Math.round(lerp(248, 203, ct)),
      Math.round(lerp(250, 213, ct)),
      Math.round(lerp(252, 225, ct)),
      Math.round(cov * 255),
    ]);
  }

  // Center teal core orb
  const dCore = Math.hypot(px, py - 60) - 19;
  if (dCore < 1.5) {
    const cov = clamp(0.5 - dCore * 0.5, 0, 1);
    color = mixRgba(color, [20, 184, 166, Math.round(cov * 255)]);
  }

  // Orbit amber indicator dot at arc tip
  const dOrb = Math.hypot(px - endX, py - endY) - 20;
  if (dOrb < 1.5) {
    const cov = clamp(0.5 - dOrb * 0.5, 0, 1);
    color = mixRgba(color, [245, 158, 11, Math.round(cov * 255)]);
  }

  return color;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function renderPng(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0; // filter None
    for (let x = 0; x < size; x++) {
      // 2x2 supersampling for crisp edges
      let r = 0, g = 0, b = 0, a = 0;
      for (const oy of [0.25, 0.75]) {
        for (const ox of [0.25, 0.75]) {
          const nx = ((x + ox) / size) * 2 - 1;
          const ny = ((y + oy) / size) * 2 - 1;
          const c = sampleIconPixel(nx, ny);
          r += c[0];
          g += c[1];
          b += c[2];
          a += c[3];
        }
      }
      const idx = rowStart + 1 + x * 4;
      raw[idx] = Math.round(r / 4);
      raw[idx + 1] = Math.round(g / 4);
      raw[idx + 2] = Math.round(b / 4);
      raw[idx + 3] = Math.round(a / 4);
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw, { level: 9 });
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function buildIco(entries) {
  // ICONDIR header (6 bytes) + N * ICONDIRENTRY (16 bytes each)
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type = ICO
  header.writeUInt16LE(entries.length, 4);

  let offset = 6 + entries.length * 16;
  const dirEntries = [];
  const payloads = [];

  for (const { size, png } of entries) {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size;
    entry[1] = size >= 256 ? 0 : size;
    entry[2] = 0; // palette
    entry[3] = 0; // reserved
    entry.writeUInt16LE(1, 4); // planes
    entry.writeUInt16LE(32, 6); // bpp
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    dirEntries.push(entry);
    payloads.push(png);
    offset += png.length;
  }

  return Buffer.concat([header, ...dirEntries, ...payloads]);
}

const png512 = renderPng(512);
fs.writeFileSync(path.join(BUILD_DIR, 'icon.png'), png512);

const icoSizes = [16, 32, 48, 64, 128, 256];
const icoEntries = icoSizes.map((size) => ({ size, png: renderPng(size) }));
fs.writeFileSync(path.join(BUILD_DIR, 'icon.ico'), buildIco(icoEntries));

console.log(`Generated icons in ${BUILD_DIR}: icon.svg, icon.png (512px), icon.ico (${icoSizes.join('/')}px)`);
