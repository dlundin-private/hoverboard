// The plants of the biodiversity mode: Swedish wild species, from meadow flowers to oak.
//
// kind: 'flower' (small plants: many, drawn as tufts on the GPU), 'bush' or 'tree' (single, drawn as
// instanced meshes; grown trees are solid). need: diversity points to unlock. grow: seconds to full size.
// col: colour in the picker and on the map. ground: colour of the ground seen from far away where the plant grows.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { SPECIES, SP } from '../world/trees.js';

export const PLANTS = [
  { id: 'klover', col: '#f4f1e6', name: 'Vitklöver', kind: 'flower', need: 0, grow: 5, ground: 0xb9c79a },
  { id: 'prastkrage', col: '#ffffff', name: 'Prästkrage', kind: 'flower', need: 0, grow: 6, ground: 0xd5d6b0 },
  { id: 'blaklint', col: '#2f55e0', name: 'Blåklint', kind: 'flower', need: 0, grow: 6, ground: 0x5b76c4 },
  { id: 'vallmo', col: '#e32618', name: 'Vallmo', kind: 'flower', need: 10, grow: 6, ground: 0xc4452e },
  { id: 'ormbunke', col: '#3f8a2a', name: 'Ormbunke', kind: 'flower', need: 25, grow: 8, ground: 0x3f7a2c },
  { id: 'nypon', col: '#f58fb4', name: 'Nyponros', kind: 'bush', need: 45, grow: 14, ground: 0x4c7a3c },
  { id: 'bjork', col: '#8fb84c', name: 'Björk', kind: 'tree', need: 75, grow: 26, ground: 0x5f8a38 },
  { id: 'rallarros', col: '#d23a9c', name: 'Rallarros', kind: 'flower', need: 110, grow: 8, ground: 0xb0509a },
  { id: 'blabar', col: '#3344a8', name: 'Blåbär', kind: 'bush', need: 160, grow: 12, ground: 0x46703a },
  { id: 'ronn', col: '#e2371c', name: 'Rönn', kind: 'tree', need: 220, grow: 28, ground: 0x5f8a38 },
  { id: 'ljung', col: '#a04fa8', name: 'Ljung', kind: 'flower', need: 300, grow: 8, ground: 0x8d5a92 },
  { id: 'hassel', col: '#9fc45a', name: 'Hassel', kind: 'bush', need: 390, grow: 16, ground: 0x5a8a3a },
  { id: 'tall', col: '#36502b', name: 'Tall', kind: 'tree', need: 500, grow: 32, ground: 0x4a6b34 },
  { id: 'kungsljus', col: '#ffd21f', name: 'Kungsljus', kind: 'flower', need: 640, grow: 9, ground: 0xc9b440 },
  { id: 'gran', col: '#24432a', name: 'Gran', kind: 'tree', need: 800, grow: 34, ground: 0x3a5a30 },
  { id: 'ek', col: '#46752c', name: 'Ek', kind: 'tree', need: 1000, grow: 40, ground: 0x557f34 },
];

// ---------- small plants: one tuft per species, in metres, with vertex colours
function tuftBuilder(seed) {
  let a = seed; const r = () => { a = (a * 1664525 + 1013904223) >>> 0; return a / 4294967296; };
  const pos = [], col = [], c = new THREE.Color();
  const tri = (p, q, s, hex, k = 1) => { pos.push(...p, ...q, ...s); c.setHex(hex); for (let i = 0; i < 3; i++) col.push(c.r * k, c.g * k, c.b * k); };
  const stem = (x, z, X, Z, h, w = 0.014, hex = 0x4c8a2e) => { const t = r() * 6.28, dx = Math.cos(t) * w, dz = Math.sin(t) * w; tri([x - dx, 0, z - dz], [x + dx, 0, z + dz], [X, h, Z], hex); };
  const leaf = (x, z, L, h, hex = 0x4f9030, w = 0.03) => { const t = r() * 6.28, dx = Math.cos(t), dz = Math.sin(t); tri([x - dz * w, 0, z + dx * w], [x + dz * w, 0, z - dx * w], [x + dx * L, h, z + dz * L], hex); };
  // n petals around a head at (x,y,z), tilted so it shows from the side; cup lifts the petal tips
  const head = (x, y, z, n, R, hex, mid, cup = 0.15, wide = 0.9, midR = 0.3) => {
    const ta = 0.35 + r() * 0.5, ya = r() * 6.28, st = Math.sin(ta), ct = Math.cos(ta), sy = Math.sin(ya), cy = Math.cos(ya);
    const at = (rr, b, up) => { const px = Math.cos(b) * rr, pz = Math.sin(b) * rr, y1 = up * ct - pz * st, z1 = up * st + pz * ct; return [x + px * cy + z1 * sy, y + y1, z - px * sy + z1 * cy]; };
    const d = (Math.PI / n) * wide;
    for (let i = 0; i < n; i++) { const b = (i / n) * 6.283; tri(at(0, 0, 0), at(R, b + d, R * cup), at(R, b - d, R * cup), hex, i % 2 ? 1 : 0.88); }
    if (mid) for (let i = 0; i < 3; i++) tri(at(0, 0, R * 0.22), at(R * midR, (i / 3) * 6.283, R * 0.08), at(R * midR, ((i + 1) / 3) * 6.283, R * 0.08), mid);
  };
  const spike = (x, z, h, from, n, R, hex, tip) => { for (let i = 0; i < n; i++) { const t = i / (n - 1), y = h * (from + (1 - from) * t), b = i * 2.4, w = R * (1.1 - t * 0.8), X = Math.cos(b), Z = Math.sin(b); tri([x, y + w * 0.5, z], [x + X * w - Z * w * 0.6, y - w * 0.1, z + Z * w + X * w * 0.6], [x + X * w + Z * w * 0.6, y - w * 0.1, z + Z * w - X * w * 0.6], t > 0.85 && tip ? tip : hex, 0.85 + 0.15 * (i % 2)); } };
  const each = (n, R, fn) => { for (let i = 0; i < n; i++) { const b = (i / n) * 6.283 + r(), d = R * (0.35 + 0.65 * r()); fn(Math.cos(b) * d, Math.sin(b) * d, r()); } };
  const done = () => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); return g; };
  return { tri, stem, leaf, head, spike, each, done, r };
}
const FLOWER_GEO = {
  klover: (b) => { b.each(6, 0.42, (x, z, q) => { const h = 0.2 + q * 0.1; b.stem(x, z, x, z, h); b.head(x, h, z, 5, 0.075, 0xf4f1e6, 0xf2c9d2, 0.5, 1.1, 0.6); b.head(x, h + 0.03, z, 4, 0.05, 0xffffff, 0, 1.1, 1.1); }); b.each(8, 0.45, (x, z) => b.leaf(x, z, 0.12, 0.09, 0x4c9a38, 0.06)); },
  prastkrage: (b) => { b.each(5, 0.4, (x, z, q) => { const h = 0.36 + q * 0.2; b.stem(x, z, x, z, h); b.head(x, h, z, 8, 0.12, 0xffffff, 0xf4b81e, 0.05, 0.85, 0.36); }); b.each(5, 0.3, (x, z) => b.leaf(x, z, 0.14, 0.16)); },
  blaklint: (b) => { b.each(6, 0.42, (x, z, q) => { const h = 0.4 + q * 0.24; b.stem(x, z, x, z, h, 0.012, 0x6d9360); b.head(x, h, z, 7, 0.095, 0x2f55e0, 0x5a2aa8, 0.45, 0.7, 0.4); }); b.each(5, 0.3, (x, z) => b.leaf(x, z, 0.1, 0.26, 0x6d9360, 0.015)); },
  vallmo: (b) => { b.each(5, 0.42, (x, z, q) => { const h = 0.38 + q * 0.24; b.stem(x, z, x, z, h); b.head(x, h, z, 4, 0.125, 0xe32618, 0x1c1417, 0.45, 1.25, 0.3); }); b.each(5, 0.3, (x, z) => b.leaf(x, z, 0.14, 0.15)); },
  ormbunke: (b) => { for (let f = 0; f < 8; f++) { const a = (f / 8) * 6.283 + b.r() * 0.4, L = 0.55 + b.r() * 0.2, dx = Math.cos(a), dz = Math.sin(a); for (let s = 0; s < 4; s++) { const t0 = s / 4, t1 = (s + 1) / 4, w = 0.13 * Math.sin(Math.PI * (t0 * 0.75 + 0.22)), y = (t) => 0.62 * Math.sin(t * 2.2) * (1 - t * 0.25), A = [dx * L * t0, y(t0), dz * L * t0], B = [dx * L * t1, y(t1), dz * L * t1]; b.tri(A, [A[0] - dz * w, A[1] - 0.02, A[2] + dx * w], B, 0x3f8a2a, 1); b.tri(A, B, [A[0] + dz * w, A[1] - 0.02, A[2] - dx * w], 0x3f8a2a, 0.8); } } },
  rallarros: (b) => { b.each(4, 0.4, (x, z, q) => { const h = 0.9 + q * 0.45; b.stem(x, z, x, z, h, 0.018, 0x7a4a3c); b.spike(x, z, h, 0.45, 13, 0.1, 0xd23a9c, 0x8a2f5a); b.leaf(x, z, 0.16, 0.3, 0x4f8a3a, 0.02); b.leaf(x, z, 0.16, 0.42, 0x4f8a3a, 0.02); }); },
  ljung: (b) => { b.each(11, 0.45, (x, z, q) => { const h = 0.22 + q * 0.16; b.stem(x, z, x, z, h, 0.02, 0x5a5a34); b.spike(x, z, h, 0.25, 6, 0.05, 0xa04fa8, 0xc07ac6); }); },
  kungsljus: (b) => { b.each(2, 0.3, (x, z, q) => { const h = 1.25 + q * 0.4; b.stem(x, z, x, z, h, 0.03, 0x8aa06a); b.spike(x, z, h, 0.4, 16, 0.1, 0xffd21f, 0xb9c25a); for (let i = 0; i < 5; i++) b.leaf(x, z, 0.26, 0.14, 0x9db082, 0.07); }); },
};
export const flowerGeometry = (p, i) => { const b = tuftBuilder(1000 + i * 77); FLOWER_GEO[p.id](b); return b.done(); };

// ---------- bushes and trees: trunk, crown and optional dots (berries, blossom) on the crown
function dots(n, size, seed, squash = 1) {
  let a = seed; const r = () => { a = (a * 1664525 + 1013904223) >>> 0; return a / 4294967296; };
  const g = [];
  for (let i = 0; i < n; i++) { const y = 0.95 - 1.55 * ((i + 0.5) / n), rad = Math.sqrt(1 - y * y), b = i * 2.4 + r() * 0.5; g.push(new THREE.TetrahedronGeometry(size * (0.75 + 0.5 * r())).scale(1, squash, 1).translate(Math.cos(b) * rad * 1.0, y, Math.sin(b) * rad * 1.0)); }
  const m = mergeGeometries(g.map((q) => (q.index ? q.toNonIndexed() : q))); m.deleteAttribute('uv'); return m;
}
const tree = (k, o = {}) => { const s = SPECIES[k]; return { trunk: s.trunk, birch: s.birch, crown: s.crown, ts: s.ts, cy: s.cy, cs: s.cs, cols: s.cols, sp: k, ...o }; };
const bushCrown = SPECIES[SP.broad].crown;
export const WOODY = {
  bjork: tree(SP.birch, { size: [0.85, 1.2] }),
  tall: tree(SP.pine, { size: [0.85, 1.2] }),
  gran: tree(SP.spruce, { size: [0.85, 1.25] }),
  ronn: tree(SP.broad, { size: [0.7, 0.9], cols: [0x5a8f35, 0x679a3c], dots: dots(26, 0.13, 5), dotCol: 0xe2371c }),
  ek: tree(SP.broad, { size: [1.35, 1.7], cols: [0x46752c, 0x3d6a28, 0x50802f], cs: (s) => [2.6 * s, 2.0 * s, 2.6 * s], ts: (s) => [1.4 * s, 2.4 * s, 1.4 * s] }),
  nypon: { crown: bushCrown, cy: 0.6, cs: (s) => [1.1 * s, 0.85 * s, 1.1 * s], cols: [0x3f7a35, 0x4a853a], size: [0.8, 1.15], dots: dots(22, 0.14, 11, 0.6), dotCol: 0xf58fb4 },
  blabar: { crown: bushCrown, cy: 0.2, cs: (s) => [0.95 * s, 0.38 * s, 0.95 * s], cols: [0x3d7338, 0x4b8040], size: [0.8, 1.2], dots: dots(24, 0.09, 13), dotCol: 0x3344a8 },
  hassel: { crown: bushCrown, cy: 1.35, cs: (s) => [1.5 * s, 1.5 * s, 1.5 * s], cols: [0x6f9f3c, 0x7daa45], size: [0.85, 1.2] },
};
