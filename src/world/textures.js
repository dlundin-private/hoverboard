// Procedural surface textures (generated at start, no image files): asphalt, paving, gravel,
// brick, wooden panelling, render, roof tiles, bark, leaves, soil, wood, ground.
// Each texture is a tileable RGBA data texture used as *detail*:
//   R  brightness multiplier around 0.5 (0.5 = unchanged)
//   G  overlay mask (mortar, joints) mixed toward an overlay colour in the shader
//   B  roughness map (0 = mirror, 1 = matt): a base per surface, worn and damp patches from noise, rougher joints
//   A  ambient occlusion: pits and joints that lie lower than what is around them
// so the material's own colour (and per-house colours) stays in charge of the hue.
import * as THREE from 'three';

const N = 512;

function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// tileable value noise with `cells` lattice cells across the texture
function noise(cells, rnd) {
  const g = new Float32Array(cells * cells); for (let i = 0; i < g.length; i++) g[i] = rnd();
  const out = new Float32Array(N * N), s = cells / N;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const fx = x * s, fy = y * s, ix = Math.floor(fx), iy = Math.floor(fy), ax = fx - ix, ay = fy - iy;
    const sx = ax * ax * (3 - 2 * ax), sy = ay * ay * (3 - 2 * ay);
    const a = g[(iy % cells) * cells + (ix % cells)], b = g[(iy % cells) * cells + ((ix + 1) % cells)];
    const c = g[((iy + 1) % cells) * cells + (ix % cells)], d = g[((iy + 1) % cells) * cells + ((ix + 1) % cells)];
    out[y * N + x] = a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  }
  return out;
}
function fbm(rnd, octs) { // octs: [[cells, weight], ...] -> centred around 0
  const out = new Float32Array(N * N);
  for (const [cells, w] of octs) { const n = noise(cells, rnd); for (let i = 0; i < out.length; i++) out[i] += (n[i] - 0.5) * w; }
  return out;
}
// [base roughness, how much patches vary, how much bright grains shine]
const ROUGH = { asphalt: [0.78, 0.5, 0.5], pavers: [0.66, 0.4, 0.4], gravel: [0.92, 0.15, 0.2], brick: [0.84, 0.2, 0.3], panel: [0.58, 0.3, 0.6], render: [0.86, 0.2, 0.2], rooftile: [0.55, 0.4, 0.6],
  roofflat: [0.85, 0.35, 0.3], bark: [0.92, 0.1, 0.3], leaves: [0.5, 0.25, 0.35], soil: [0.9, 0.35, 0.2], wood: [0.66, 0.3, 0.5], ground: [0.9, 0.25, 0.3], concrete: [0.76, 0.35, 0.4] };
// mean over a (2r+1)-square, tiling
function blur(src, r) {
  const a = new Float32Array(N * N), b = new Float32Array(N * N), k = 1 / (2 * r + 1);
  for (let y = 0; y < N; y++) { let s = 0; const o = y * N; for (let x = -r; x <= r; x++) s += src[o + ((x + N) % N)]; for (let x = 0; x < N; x++) { a[o + x] = s * k; s += src[o + ((x + r + 1) % N)] - src[o + ((x - r + N) % N)]; } }
  for (let x = 0; x < N; x++) { let s = 0; for (let y = -r; y <= r; y++) s += a[((y + N) % N) * N + x]; for (let y = 0; y < N; y++) { b[y * N + x] = s * k; s += a[((y + r + 1) % N) * N + x] - a[((y - r + N) % N) * N + x]; } }
  return b;
}
function make(fn, seed, [base, vary, shine]) {
  const rnd = rng(seed), data = new Uint8Array(N * N * 4);
  const R = new Float32Array(N * N).fill(0.5), G = new Float32Array(N * N);
  fn(R, G, rnd);
  const wear = noise(5, rnd), fine = noise(18, rnd), low = blur(R, 5);
  for (let i = 0; i < N * N; i++) { data[i * 4] = Math.max(0, Math.min(255, R[i] * 255)); data[i * 4 + 1] = Math.max(0, Math.min(255, G[i] * 255)); 
    data[i * 4 + 2] = Math.max(20, Math.min(255, (base + (wear[i] * 0.65 + fine[i] * 0.35 - 0.5) * vary - (R[i] - 0.5) * shine + G[i] * 0.2) * 255));
    data[i * 4 + 3] = Math.max(70, Math.min(255, (1 - Math.max(0, low[i] - R[i]) * 3.2 - G[i] * 0.35) * 255)); }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = 8; t.colorSpace = THREE.NoColorSpace; t.needsUpdate = true;
  return t;
}
const idx = (x, y) => (((y % N) + N) % N) * N + (((x % N) + N) % N);
function line(R, x0, y0, x1, y1, v, w = 1) { // darken along a line (cracks, joints)
  const L = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
  for (let k = 0; k <= L; k++) { const x = Math.round(x0 + (x1 - x0) * k / L), y = Math.round(y0 + (y1 - y0) * k / L); for (let d = 0; d < w; d++) R[idx(x + d, y)] *= v; }
}

const GEN = {
  // 4 m of road per tile: fine aggregate, darker tar patches, a few cracks
  asphalt: (R, G, rnd) => {
    const f = fbm(rnd, [[6, 0.16], [24, 0.08], [96, 0.06]]);
    for (let i = 0; i < R.length; i++) { R[i] = 0.5 + f[i]; const r = rnd(); if (r < 0.10) R[i] += (rnd() - 0.4) * 0.35; }
    const patch = noise(5, rnd); for (let i = 0; i < R.length; i++) if (patch[i] > 0.74) R[i] *= 0.94;
    for (let c = 0; c < 4; c++) { let x = rnd() * N, y = rnd() * N, a = rnd() * 6.28; for (let s = 0; s < 40; s++) { const nx = x + Math.cos(a) * 4, ny = y + Math.sin(a) * 4; line(R, x, y, nx, ny, 0.8); x = nx; y = ny; a += (rnd() - 0.5) * 0.9; } }
  },
  // 2 m per tile: 0.5 m concrete paving slabs with joints
  pavers: (R, G, rnd) => {
    const f = fbm(rnd, [[16, 0.08], [64, 0.07]]), T = N / 4;
    const tint = Array.from({ length: 16 }, () => (rnd() - 0.5) * 0.12);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = y * N + x, tx = Math.floor(x / T), ty = Math.floor(y / T), jx = x % T, jy = y % T;
      R[i] = 0.52 + f[i] + tint[ty * 4 + tx] + (rnd() < 0.05 ? (rnd() - 0.5) * 0.15 : 0);
      if (jx < 3 || jy < 3) { G[i] = 1; R[i] *= 0.75; }
    }
  },
  // gravel / grus paths
  gravel: (R, G, rnd) => {
    const f = fbm(rnd, [[32, 0.1], [128, 0.12]]);
    for (let i = 0; i < R.length; i++) R[i] = 0.5 + f[i];
    for (let s = 0; s < 9000; s++) { const x = Math.floor(rnd() * N), y = Math.floor(rnd() * N), v = 0.75 + rnd() * 0.6, r = 1 + Math.floor(rnd() * 2); for (let dy = 0; dy < r; dy++) for (let dx = 0; dx < r; dx++) R[idx(x + dx, y + dy)] *= v; }
  },
  // 2 m per tile: running bond bricks 0.25 x 0.065 m with mortar
  brick: (R, G, rnd) => {
    const f = fbm(rnd, [[32, 0.08], [128, 0.06]]), bw = N / 8, bh = N / 26;
    for (let y = 0; y < N; y++) {
      const row = Math.floor(y / bh), off = row % 2 ? bw / 2 : 0;
      for (let x = 0; x < N; x++) {
        const i = y * N + x, col = Math.floor((x + off) / bw), jx = (x + off) % bw, jy = y % bh;
        const h = Math.sin(row * 127.1 + col * 311.7) * 43758.5453, tint = (h - Math.floor(h) - 0.5) * 0.25;
        R[i] = 0.5 + tint + f[i];
        if (jx < 3 || jy < 3) { G[i] = 1; R[i] = 0.5 + f[i] * 0.5; }
      }
    }
  },
  // 2 m per tile: Swedish vertical board-and-batten panelling ("lockpanel")
  panel: (R, G, rnd) => {
    const grain = fbm(rnd, [[4, 0.06], [64, 0.05]]), bw = N / 10;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = y * N + x, b = Math.floor(x / bw), jx = x % bw;
      const streak = Math.sin((y * 0.05 + b * 13.1) + Math.sin(x * 0.4 + b) * 0.6) * 0.04;
      R[i] = 0.52 + grain[i] + streak + ((b * 37) % 7 - 3) * 0.008;
      if (jx < 4) R[i] *= 0.62;                       // shadow beside the batten
      else if (jx < 10) R[i] *= 1.08;                 // batten edge catches light
    }
  },
  // fine render / puts for larger buildings
  render: (R, G, rnd) => { const f = fbm(rnd, [[8, 0.07], [64, 0.05], [256, 0.05]]); for (let i = 0; i < R.length; i++) R[i] = 0.5 + f[i]; },
  // 2 m per tile: concrete roof tiles in rows, each tile rounded
  rooftile: (R, G, rnd) => {
    const f = fbm(rnd, [[16, 0.06], [128, 0.05]]), tw = N / 7, th = N / 6;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = y * N + x, row = Math.floor(y / th), off = row % 2 ? tw / 2 : 0, u = ((x + off) % tw) / tw, v = (y % th) / th;
      R[i] = 0.5 + f[i] + Math.cos((u - 0.5) * Math.PI) * 0.12 - v * 0.14 + (v > 0.9 ? -0.18 : 0);
    }
  },
  // flat roofs: tar paper / gravel
  roofflat: (R, G, rnd) => { const f = fbm(rnd, [[16, 0.08], [128, 0.1]]); for (let i = 0; i < R.length; i++) R[i] = 0.5 + f[i] + (rnd() < 0.08 ? (rnd() - 0.5) * 0.2 : 0); },
  // vertical bark
  bark: (R, G, rnd) => {
    const f = fbm(rnd, [[6, 0.1], [48, 0.08]]);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const i = y * N + x; R[i] = 0.5 + f[i] + Math.sin(x * 0.18 + Math.sin(y * 0.03) * 3 + f[i] * 8) * 0.12; }
  },
  // leaf clusters for crowns, bushes and hedges
  leaves: (R, G, rnd) => {
    const base = fbm(rnd, [[12, 0.12]]); for (let i = 0; i < R.length; i++) R[i] = 0.42 + base[i];
    for (let s = 0; s < 5200; s++) {
      const x = rnd() * N, y = rnd() * N, a = rnd() * 6.28, l = 5 + rnd() * 6, w = 2 + rnd() * 2, v = 0.75 + rnd() * 0.6;
      for (let k = -l; k <= l; k++) for (let j = -w; j <= w; j++) { if ((k * k) / (l * l) + (j * j) / (w * w) > 1) continue; const i = idx(Math.round(x + Math.cos(a) * k - Math.sin(a) * j), Math.round(y + Math.sin(a) * k + Math.cos(a) * j)); R[i] = R[i] * 0.3 + v * 0.7; }
    }
  },
  soil: (R, G, rnd) => { const f = fbm(rnd, [[12, 0.12], [64, 0.1], [256, 0.08]]); for (let i = 0; i < R.length; i++) R[i] = 0.5 + f[i]; },
  wood: (R, G, rnd) => { const f = fbm(rnd, [[4, 0.05], [32, 0.04]]); for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const i = y * N + x; R[i] = 0.52 + f[i] + Math.sin(x * 0.09 + Math.sin(y * 0.02) * 2 + f[i] * 10) * 0.05; } },
  // ground under the grass and on lawns: mottled earth and grass
  ground: (R, G, rnd) => { const f = fbm(rnd, [[6, 0.14], [32, 0.1], [160, 0.1]]); for (let i = 0; i < R.length; i++) R[i] = 0.5 + f[i] + (rnd() < 0.15 ? (rnd() - 0.5) * 0.12 : 0); },
  // cast concrete (ramps, wall caps, steps)
  concrete: (R, G, rnd) => { const f = fbm(rnd, [[8, 0.06], [64, 0.06], [256, 0.06]]); for (let i = 0; i < R.length; i++) R[i] = 0.52 + f[i] + (rnd() < 0.03 ? -0.12 : 0); },
};

const cache = new Map();
export function tex(name) {
  if (!cache.has(name)) cache.set(name, make(GEN[name], [...name].reduce((h, c) => h * 31 + c.charCodeAt(0), 7), ROUGH[name]));
  return cache.get(name);
}
