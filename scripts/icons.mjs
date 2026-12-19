// Draws the app icons (PNG) without any image library: an orange tile with a white hoverboard
// skimming over cut grass. Writes public/icons/*.png. Run: node scripts/icons.mjs
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';

function png(w, h, rgba) {
  const crcT = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcT[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4); }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const hex = (c) => [(c >> 16) & 255, (c >> 8) & 255, c & 255];
// signed distance to a rounded box centred at (cx, cy)
const rbox = (x, y, cx, cy, hw, hh, r) => { const qx = Math.abs(x - cx) - hw + r, qy = Math.abs(y - cy) - hh + r; return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r; };

// colour of the icon at (u, v) in 0..1; pad shrinks the art for maskable icons (safe zone)
function shade(u, v, pad) {
  const s = 1 - 2 * pad, x = (u - pad) / s, y = (v - pad) / s;
  // background: warm orange, a touch lighter at the top
  let c = [255 - y * 30, 120 - y * 25, 40 - y * 10];
  // grass band at the bottom with blades, a cut stripe where the board passed
  const ground = 0.72 + 0.03 * Math.sin(x * 9);
  if (y > ground) c = hex(0x2f8f3a);
  for (let k = 0; k < 16; k++) { const bx = (k + 0.5) / 16, bh = 0.09 + 0.05 * ((k * 7) % 5) / 5; if (Math.abs(x - bx) < 0.012 * (1 - (ground - y) / bh) && y > ground - bh && y <= ground && Math.abs(x - 0.5) > 0.3) c = hex(0x3fae49); }
  if (y > ground && Math.abs(x - 0.5) < 0.3) c = hex(0x6b8f3a);
  // glow under the board
  const glow = Math.exp(-(((x - 0.5) / 0.32) ** 2 + ((y - 0.64) / 0.05) ** 2));
  c = c.map((v2, i) => v2 + glow * ([255, 240, 200][i] - v2) * 0.7);
  // the board: white rounded deck, dark grip, orange stripe
  const d = rbox(x, y, 0.5, 0.52, 0.36, 0.075, 0.075);
  if (d < 0) c = hex(0xf6f3ee);
  if (rbox(x, y, 0.5, 0.505, 0.31, 0.04, 0.04) < 0) c = hex(0x23272e);
  if (rbox(x, y, 0.5, 0.505, 0.24, 0.009, 0.009) < 0) c = hex(0xff6a1a);
  return c;
}

function icon(size, pad) {
  const buf = Buffer.alloc(size * size * 4), SS = 3;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let r = 0, g = 0, b = 0;
    for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) { const c = shade((x + (sx + 0.5) / SS) / size, (y + (sy + 0.5) / SS) / size, pad); r += c[0]; g += c[1]; b += c[2]; }
    const i = (y * size + x) * 4, n = SS * SS;
    buf[i] = Math.round(r / n); buf[i + 1] = Math.round(g / n); buf[i + 2] = Math.round(b / n); buf[i + 3] = 255;
  }
  return png(size, size, buf);
}

mkdirSync('public/icons', { recursive: true });
for (const [name, size, pad] of [['icon-192.png', 192, 0], ['icon-512.png', 512, 0], ['maskable-512.png', 512, 0.1], ['apple-touch-icon.png', 180, 0]]) {
  writeFileSync('public/icons/' + name, icon(size, pad));
  console.log('public/icons/' + name);
}
