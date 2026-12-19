// Tree species: cheap low-poly models drawn as instanced meshes (thousands per world), and
// a picker that chooses species from the climate zone, OSM's leaf_type and where the tree
// stands. Each species has a trunk and a crown geometry in unit size, scaled by the tree's s.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const ni = (g) => (g.index ? g.toNonIndexed() : g);
function lumpy(g, amp, seed) {
  g = ni(g); const p = g.attributes.position, m = new Map(); let a = seed >>> 0;
  const r = () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 - 0.5; };
  for (let i = 0; i < p.count; i++) {
    const k = Math.round(p.getX(i) * 1e3) + ',' + Math.round(p.getY(i) * 1e3) + ',' + Math.round(p.getZ(i) * 1e3);
    if (!m.has(k)) m.set(k, [r() * amp, r() * amp, r() * amp]); const d = m.get(k);
    p.setXYZ(i, p.getX(i) + d[0], p.getY(i) + d[1], p.getZ(i) + d[2]);
  }
  g.computeVertexNormals(); return g;
}
const strip = (g) => { g.deleteAttribute('uv'); return ni(g); };

// spruce: three stacked cones
function spruceCrown() {
  const parts = [[1.0, 0.5, 0.0], [0.78, 0.42, 0.3], [0.55, 0.36, 0.55], [0.3, 0.3, 0.75]].map(([r, h, y]) => strip(new THREE.ConeGeometry(r, h, 8, 1).translate(0, y + h / 2, 0)));
  return lumpy(mergeGeometries(parts), 0.05, 3);
}
// pine: an irregular cloud of a few clumps at the top of a long bare trunk
function pineCrown() {
  const b = [[0, 0, 0, 1], [0.75, -0.35, 0.25, 0.7], [-0.6, -0.25, -0.35, 0.72], [0.15, 0.45, -0.3, 0.6], [-0.3, -0.55, 0.55, 0.55]];
  return lumpy(mergeGeometries(b.map(([x, y, z, r]) => strip(new THREE.IcosahedronGeometry(r, 1).scale(1, 0.62, 1).translate(x, y, z)))), 0.12, 9);
}
// palm: drooping fronds around the top of the trunk
function palmCrown() {
  const parts = [];
  for (let f = 0; f < 8; f++) {
    const a = (f / 8) * Math.PI * 2, pos = [];
    for (let s = 0; s < 4; s++) {
      const t0 = s / 4, t1 = (s + 1) / 4, w0 = Math.sin(t0 * Math.PI) * 0.35 + 0.05, w1 = Math.sin(t1 * Math.PI) * 0.35 + 0.05;
      const P = (t, w) => { const r = t * 2.2, y = 0.5 * Math.sin(t * Math.PI * 0.8) - t * t * 1.1; return [Math.cos(a) * r - Math.sin(a) * w, y, Math.sin(a) * r + Math.cos(a) * w]; };
      const a0 = P(t0, -w0), b0 = P(t0, w0), a1 = P(t1, -w1), b1 = P(t1, w1);
      pos.push(...a0, ...b0, ...b1, ...a0, ...b1, ...a1);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals(); parts.push(g);
  }
  return mergeGeometries(parts);
}
// saguaro-like cactus: column with two arms
function cactus() {
  const col = strip(new THREE.CylinderGeometry(0.22, 0.25, 1, 8).translate(0, 0.5, 0));
  const arm = (side, y, h) => [strip(new THREE.CylinderGeometry(0.13, 0.13, 0.35, 6).rotateZ(Math.PI / 2).translate(side * 0.3, y, 0)), strip(new THREE.CylinderGeometry(0.13, 0.14, h, 6).translate(side * 0.47, y + h / 2, 0))];
  return mergeGeometries([col, ...arm(1, 0.45, 0.3), ...arm(-1, 0.6, 0.22)]);
}

// bare winter crown: tapered limbs from the top of the trunk, each with a few twigs (unit crown space)
function bareCrown(seed, spread, up) {
  let a = seed >>> 0; const rnd = () => { a = (a * 1664525 + 1013904223) >>> 0; return a / 4294967296; };
  const parts = [], Y = new THREE.Vector3(0, 1, 0);
  const limb = (from, to, r0, r1) => {
    const d = new THREE.Vector3().subVectors(to, from), L = d.length();
    const g = strip(new THREE.CylinderGeometry(r1, r0, L, 5, 1).translate(0, L / 2, 0));
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(Y, d.normalize())); g.translate(from.x, from.y, from.z); parts.push(g);
  };
  const base = new THREE.Vector3(0, -0.7, 0);
  limb(new THREE.Vector3(0, -0.75, 0), new THREE.Vector3(0, 0.75, 0), 0.07, 0.025);   // leader
  const n = 7;
  for (let k = 0; k < n; k++) {
    const ang = (k / n) * Math.PI * 2 + rnd() * 0.6, y0 = -0.6 + rnd() * 0.6;
    const start = new THREE.Vector3(0, y0, 0), end = new THREE.Vector3(Math.cos(ang) * spread * (0.7 + rnd() * 0.3), y0 + up * (0.6 + rnd() * 0.5), Math.sin(ang) * spread * (0.7 + rnd() * 0.3));
    limb(start, end, 0.05, 0.018);
    for (let t = 0; t < 3; t++) {
      const p = new THREE.Vector3().lerpVectors(start, end, 0.45 + t * 0.2), ta = ang + (rnd() - 0.5) * 1.6;
      limb(p, new THREE.Vector3(p.x + Math.cos(ta) * 0.3, p.y + 0.25 + rnd() * 0.2, p.z + Math.sin(ta) * 0.3), 0.018, 0.008);
    }
  }
  void base; return mergeGeometries(parts);
}

const trunkGeo = new THREE.CylinderGeometry(0.18, 0.26, 1, 6).translate(0, 0.5, 0);
const thinTrunk = new THREE.CylinderGeometry(0.12, 0.2, 1, 6).translate(0, 0.5, 0);
const palmTrunk = (() => { const g = new THREE.CylinderGeometry(0.13, 0.2, 1, 6, 6, true).translate(0, 0.5, 0); const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const y = p.getY(i); p.setX(i, p.getX(i) + y * y * 0.35); } g.computeVertexNormals(); return g; })();
const none = new THREE.BufferGeometry(); none.setAttribute('position', new THREE.Float32BufferAttribute([], 3));

/**
 * Species: trunk/crown geometry, how to scale them by s, crown height, crown colours,
 * whether the trunk uses the birch material, and the collision radius factor.
 */
export const SPECIES = [
  { name: 'lövträd', trunk: trunkGeo, crown: lumpy(new THREE.IcosahedronGeometry(1, 1), 0.22, 11), ts: (s) => [s, 2.2 * s, s], cy: 3.7, cs: (s) => [2 * s, 2.3 * s, 2 * s], cols: [0x3f7f35, 0x356f2f, 0x4f8c3a, 0x5a8f2e] },
  { name: 'gran', trunk: thinTrunk, crown: spruceCrown(), ts: (s) => [0.7 * s, 2.0 * s, 0.7 * s], cy: 0.9, cs: (s) => [1.7 * s, 7.5 * s, 1.7 * s], cols: [0x24432a, 0x2b4d2e, 0x203d26] },
  { name: 'tall', trunk: thinTrunk, crown: pineCrown(), ts: (s) => [0.75 * s, 6.6 * s, 0.75 * s], cy: 6.6, cs: (s) => [1.5 * s, 1.5 * s, 1.5 * s], cols: [0x2f4a27, 0x36502b, 0x2b4424] },
  { name: 'björk', trunk: thinTrunk, crown: lumpy(new THREE.IcosahedronGeometry(1, 1), 0.2, 17), ts: (s) => [0.6 * s, 4.0 * s, 0.6 * s], cy: 4.6, cs: (s) => [1.35 * s, 2.6 * s, 1.35 * s], cols: [0x6f9a3a, 0x7aa043, 0x62903a], birch: true },
  { name: 'palm', trunk: palmTrunk, crown: palmCrown(), ts: (s) => [s, 6.5 * s, s], cy: 6.5, cs: (s) => [1.3 * s, 1.3 * s, 1.3 * s], cols: [0x4f8a2c, 0x5c9431, 0x467d28], cx: 2.3 },
  { name: 'kaktus', trunk: none, crown: cactus(), ts: () => [0, 0, 0], cy: 0, cs: (s) => [1.3 * s, 3.2 * s, 1.3 * s], cols: [0x4c7a3a, 0x58864a] },
  // leafless winter versions of broadleaf and birch (temperate and northern winters)
  { name: 'kal lövträd', trunk: trunkGeo, crown: bareCrown(5, 1.0, 0.9), ts: (s) => [s, 2.2 * s, s], cy: 3.7, cs: (s) => [2 * s, 2.3 * s, 2 * s], cols: [0x4f4338, 0x574a3d, 0x463c33] },
  { name: 'kal björk', trunk: thinTrunk, crown: bareCrown(8, 0.7, 1.2), ts: (s) => [0.6 * s, 4.0 * s, 0.6 * s], cy: 4.6, cs: (s) => [1.35 * s, 2.6 * s, 1.35 * s], cols: [0x5a3e33, 0x6a4a3a, 0x4e3a30], birch: true },
];
// Simple far versions (level of detail, see lod.js): a handful of triangles each
const farTrunk = new THREE.CylinderGeometry(0.14, 0.2, 1, 4).translate(0, 0.5, 0);
const farBlob = lumpy(new THREE.IcosahedronGeometry(1, 0), 0.12, 21);
const farSpruce = new THREE.ConeGeometry(1, 1.05, 6).translate(0, 0.525, 0);
const farPine = lumpy(new THREE.IcosahedronGeometry(1, 0).scale(1.25, 0.7, 1.25), 0.1, 23);
const farBare = (() => { const g = []; for (let k = 0; k < 3; k++) { const a = (k / 3) * Math.PI * 2; g.push(strip(new THREE.CylinderGeometry(0.02, 0.05, 1.2, 3).translate(0, 0.6, 0).rotateZ(0.6).rotateY(a).translate(0, -0.5, 0))); } return mergeGeometries(g); })();
const FAR = [[farTrunk, farBlob], [farTrunk, farSpruce], [farTrunk, farPine], [farTrunk, farBlob], [null, null], [null, null], [farTrunk, farBare], [farTrunk, farBare]];
SPECIES.forEach((sp, k) => { sp.farTrunk = FAR[k][0]; sp.farCrown = FAR[k][1]; });

export const SP = { broad: 0, spruce: 1, pine: 2, birch: 3, palm: 4, cactus: 5, bareBroad: 6, bareBirch: 7 };

// the world's large dry regions as rough lat/lon boxes [lat0, lat1, lon0, lon1]
const ARID = [
  [15, 35, -17, 35],    // Sahara
  [12, 34, 35, 60],     // Arabia
  [24, 32, 60, 74],     // Iran-Pakistan border lands and Thar
  [-30, -15, -72, -68], // Atacama
  [25, 38, -120, -103], // south-west USA and northern Mexico
  [-32, -18, 115, 145], // central Australia
  [-30, -17, 11, 25],   // Namib and Kalahari
];
// dry-summer (Mediterranean-type) regions
const MED = [[30, 44.5, -10, 37], [32, 40, -124, -117], [-38, -30, -73, -70], [-35, -32, 17, 21], [-35, -30, 114, 119]];
export const isMed = (lat, lon) => MED.some(([a, b, c, d]) => lat >= a && lat <= b && lon >= c && lon <= d);
// Volcanic, nearly treeless islands: Iceland, the Faroes. Black sand, moss and grass, no wild forest.
export const isVolcanicTreeless = (lat, lon) => lat > 62.5 && lat < 67 && lon > -25 && lon < -6.3;
export const isArid = (lat, lon) => ARID.some(([a, b, c, d]) => lat >= a && lat <= b && lon >= c && lon <= d);

/** Climate zone from latitude, longitude and land cover. */
export function climate(lat, lon, desertShare, greenShare) {
  const a = Math.abs(lat);
  // deserts: the known dry regions, or a lot of mapped sand (cities have little green too, so green alone does not decide)
  // mapped sand counts only south of 45°: further north it is beaches, not desert
  if ((desertShare > 0.1 && a < 45) || (isArid(lat, lon) && greenShare < 0.7)) return 'desert';
  if (a < 22) return 'tropic';
  if (isMed(lat, lon)) return 'dry';
  if (a >= 66) return 'arctic';
  if (a >= 55) return 'north';
  return 'temperate';
}

/** Tree line (m above sea level) for a latitude. */
export function treeline(lat) {
  const T = [[0, 3800], [30, 3500], [45, 2100], [50, 1700], [60, 900], [65, 700], [68, 600], [72, 300]], a = Math.abs(lat);
  for (let i = 1; i < T.length; i++) if (a <= T[i][0]) { const [x0, y0] = T[i - 1], [x1, y1] = T[i]; return y0 + (y1 - y0) * (a - x0) / (x1 - x0); }
  return 200;
}

/**
 * Picks a species. where: 'forest' | 'garden' | 'street' | 'open'; leaf: 'needle' | 'broad' | null;
 * alpine: 0..1 how close to the tree line (conifers and birch take over near it).
 */
export function pickSpecies(zone, where, leaf, alpine, r, americas) {
  // deserts: palm groves (oases) and gardens of palms; cacti only grow wild in the Americas
  if (zone === 'desert') return where === 'forest' || where === 'garden' || where === 'street' ? (r() < 0.8 ? SP.palm : SP.broad) : americas && r() < 0.75 ? SP.cactus : r() < 0.6 ? SP.palm : SP.broad;
  if (zone === 'dry') return where === 'garden' && r() < 0.2 ? SP.palm : r() < 0.4 ? SP.pine : SP.broad;   // olive-like trees and stone pines
  if (zone === 'tropic') return r() < (where === 'forest' ? 0.25 : 0.45) ? SP.palm : SP.broad;
  if (zone === 'arctic') return leaf === 'needle' ? SP.pine : r() < 0.78 ? SP.birch : r() < 0.85 ? SP.pine : SP.spruce;   // mountain birch country
  if (leaf === 'needle') return r() < 0.55 ? SP.spruce : SP.pine;
  if (leaf === 'broad') return zone === 'north' && r() < 0.5 ? SP.birch : SP.broad;
  const x = r();
  if (alpine > 0.6) return x < 0.45 ? SP.birch : x < 0.8 ? SP.spruce : SP.pine;      // mountain birch at the tree line
  if (zone === 'north') {
    if (where === 'forest') return x < 0.45 ? SP.spruce : x < 0.78 ? SP.pine : x < 0.93 ? SP.birch : SP.broad;
    return x < 0.35 ? SP.birch : x < 0.75 ? SP.broad : x < 0.9 ? SP.spruce : SP.pine;
  }
  if (where === 'forest') return x < 0.55 ? SP.broad : x < 0.75 ? SP.spruce : x < 0.88 ? SP.pine : SP.birch;
  return x < 0.7 ? SP.broad : x < 0.85 ? SP.birch : SP.spruce;
}
