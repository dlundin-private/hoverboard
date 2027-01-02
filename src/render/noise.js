// Seeded gradient noise (Perlin), and two small noise maps baked from it once at start.
// The maps let shaders read several layers of noise with one texture lookup instead of computing them per vertex.
import * as THREE from 'three';

export function makeNoise(seed) {
  let a = seed >>> 0;
  const rnd = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const P = new Uint8Array(512), gx = new Float32Array(256), gy = new Float32Array(256);
  for (let i = 0; i < 256; i++) { P[i] = i; const q = rnd() * Math.PI * 2; gx[i] = Math.cos(q); gy[i] = Math.sin(q); }
  for (let i = 255; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)), t = P[i]; P[i] = P[j]; P[j] = t; }
  P.copyWithin(256, 0, 256);
  /** One layer, about -0.7..0.7, feature size 1. per: repeats after this many cells (at most 256). */
  const n2 = (x, y, per = 256) => {
    const xi = Math.floor(x), yi = Math.floor(y), u = x - xi, v = y - yi, m = (k) => ((k % per) + per) % per;
    const x0 = m(xi), x1 = m(xi + 1), y0 = m(yi), y1 = m(yi + 1);
    const a0 = P[P[x0] + y0], b0 = P[P[x1] + y0], c0 = P[P[x0] + y1], d0 = P[P[x1] + y1];
    const fu = u * u * u * (u * (u * 6 - 15) + 10), fv = v * v * v * (v * (v * 6 - 15) + 10);
    const p = gx[a0] * u + gy[a0] * v, q = gx[b0] * (u - 1) + gy[b0] * v, r = gx[c0] * u + gy[c0] * (v - 1), s = gx[d0] * (u - 1) + gy[d0] * (v - 1);
    const t = p + (q - p) * fu; return t + (r + (s - r) * fu - t) * fv;
  };
  /** Layers of halving size. */
  const fbm = (x, y, oct, gain = 0.5, per = 256) => { let s = 0, w = 1; for (let o = 0; o < oct; o++) { s += n2(x, y, per) * w; x *= 2; y *= 2; w *= gain; per = Math.min(256, per * 2); } return s; };
  return { n2, fbm, rnd };
}

// channels: [cells across the map, layers]. Each is evened out to mean 0.5 and spread 0.2.
function bake(seed, channels) {
  const N = 256, data = new Uint8Array(N * N * 4), f = new Float32Array(N * N);
  channels.forEach(([cells, oct], c) => {
    const { fbm } = makeNoise(seed + c * 101); let m = 0, v = 0;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) m += f[y * N + x] = fbm((x / N) * cells, (y / N) * cells, oct, 0.5, cells);
    m /= N * N; for (const q of f) v += (q - m) ** 2; const k = 0.2 / Math.sqrt(v / (N * N));
    for (let i = 0; i < f.length; i++) data[i * 4 + c] = Math.max(0, Math.min(255, (0.5 + (f[i] - m) * k) * 255));
  });
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
  return t;
}
/** NA covers 64 m: clumps 4 m, tufts 1 m, lean 5 m, dry patches 8 m. NB covers 512 m: patches 16 m, hue 21 m, fields 43 m, swell 85 m. */
export const NOISE_U = { uNA: { value: bake(11, [[16, 2], [64, 1], [12, 2], [8, 3]]) }, uNB: { value: bake(29, [[32, 2], [24, 3], [12, 4], [6, 3]]) } };

/**
 * The hills of the grass field: height function h(x,z), and a lake {x, z, r, y}. Other hollows below its level hold water too.
 * h is what the board rides on (flat on the water), bed(x,z) the ground under the water.
 * Crest to crest about 130 m, which suits pumping; the domain is warped so no two hills look alike.
 */
export function makeHills(seed, half) {
  const A = makeNoise(seed * 7919 + 3), B = makeNoise(seed * 104729 + 17);
  const hill = (x, z) => {
    const wx = 26 * B.n2(x / 110, z / 110), wz = 26 * B.n2(x / 110 + 40.5, z / 110 + 9.2), X = x + wx, Z = z + wz;
    const rough = Math.max(0, B.n2(x / 170 + 7.7, z / 170 + 3.1) + 0.1);   // some slopes roll with short bumps, others are smooth
    return 17 * A.fbm(X / 130 + 0.37, Z / 130 + 0.61, 2, 0.3) + 13 * A.n2(x / 390 + 20.2, z / 390 + 11.7) + 3.2 * rough * A.n2(x / 42 + 50.3, z / 42 + 80.9);
  };
  const BANK = 90, lake = { x: 0, z: 0, r: 44, y: 0 };
  const shore = (x, z) => Math.hypot(x - lake.x, z - lake.z) - lake.r - 20 * B.n2(x / 48 + 3.3, z / 48 + 6.6);
  const base = (x, z) => { const d = Math.hypot(x, z); return hill(x, z) * Math.min(1, Math.max(0, (d - 14) / 75)); };
  // The lake lies at the lowest point around it, so its banks always rise. Of ten places, the one that leaves about 6 % of the field under water.
  const all = []; for (let x = -half; x <= half; x += 20) for (let z = -half; z <= half; z += 20) all.push([x, z, base(x, z)]);
  const a0 = A.rnd() * Math.PI * 2; let best = null;
  for (let k = 0; k < 10; k++) {
    lake.x = Math.cos(a0 + k * 0.628) * half * 0.47; lake.z = Math.sin(a0 + k * 0.628) * half * 0.47;
    let lo = 1e9, wet = 0, dry = true;
    for (const [x, z, y] of all) if (shore(x, z) < BANK && y < lo) lo = y;
    for (const [x, z, y] of all) if (y < lo || shore(x, z) < 0) { wet++; if (Math.hypot(x, z) < 70) dry = false; }
    const miss = Math.abs(wet / all.length - 0.06) + (dry ? 0 : 1); if (!best || miss < best.miss) best = { miss, x: lake.x, z: lake.z, y: lo };
  }
  lake.x = best.x; lake.z = best.z; const lo = lake.y = best.y - 0.3;
  const bed = (x, z) => { const d = shore(x, z), y = base(x, z); if (d <= 0) return lo + Math.max(-3, d * 0.06); const s = Math.min(1, d / BANK); return lo + (y - lo) * (0.35 * s + 0.65 * s * s * (3 - 2 * s)); };
  return { h: (x, z) => Math.max(lo, bed(x, z)), bed, lake };
}
