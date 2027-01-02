// Biodiversity: turns a monoculture of grass into a living landscape (rules in docs/biodiversity.md).
//
// The board mows in front and, when sowing is on, sows behind. Seeds only take on mown ground. The map is divided into plots; a plot is
// worth n(n+1)/2 points where n is the number of species established in it, so mixing pays and replacing
// one monoculture with another does not. Points unlock more species. Where three or more species grow
// together they spread on their own into the grass around them.
import * as THREE from 'three';
import { PLANTS, WOODY, flowerGeometry } from './species.js';
import { CELL } from '../world/grassfield.js';
import { SSS_GLSL } from '../render/surface.js';

export const PLOT = 36;                               // metres
const ESTABLISHED = { flower: 6, bush: 2, tree: 1 };  // grown plants a plot needs before a species counts there
const MOWN = 23;                                      // grass mask value: at or below this the ground is mown
const NS = PLANTS.length, FLOWERS = PLANTS.map((p, i) => i).filter((i) => PLANTS[i].kind === 'flower');
const worth = (n) => (n * (n + 1)) / 2;
const SAVE = 'hk-eco1';

function plantMaterial(uT) {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uT);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aAt; uniform float uT; uniform float uGrow; uniform float uFar; uniform vec4 uB;')
      .replace('#include <begin_vertex>', `
        float h1=fract(sin(dot(aAt.xz,vec2(12.9898,78.233)))*43758.5453), h2=fract(h1*57.31);
        float q=clamp((uT-aAt.w)/uGrow,0.0,1.0), g=q*q*(3.0-2.0*q)*(1.0+0.12*sin(q*3.1416))*(0.8+0.45*h1);
        float dc=distance(aAt.xz,cameraPosition.xz); g*=1.0-smoothstep(uFar*0.8,uFar,dc);
        float ya=h2*6.2831, cs=cos(ya), sn=sin(ya);
        vec3 transformed=vec3(position.x*cs+position.z*sn,position.y,-position.x*sn+position.z*cs)*g;
        float k=position.y*g; transformed.x+=(sin(uT*1.5+aAt.x*0.4)+0.5*sin(uT*2.7+aAt.z*0.7))*0.06*k; transformed.z+=cos(uT*1.2+aAt.z*0.4)*0.05*k;
        // plants bow aside when the board passes over
        vec2 w=aAt.xz-uB.xy; float near=1.0-smoothstep(0.6,2.4,length(w)); transformed.xz+=normalize(w+0.001)*near*uB.z*k*0.9; transformed.y*=1.0-near*uB.z*0.55;
        transformed.y=mix(min(transformed.y,uB.w),transformed.y,smoothstep(0.9,1.5,length(w)));   // never up through the board
        transformed+=aAt.xyz;`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal=normalize(vNormal);').replace('#include <lights_fragment_end>', SSS_GLSL.replace('hkT', '0.8'));   // petals and leaves let the sun through
  };
  mat.customProgramCacheKey = () => 'hk-eco-plant';
  return mat;
}

const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, i + 8192)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export class Eco {
  /**
   * o: {parent (group to draw in), b: {minX,maxX,minZ,maxZ}, grass, hAt, mats: {leaf, trunk, birch}, phone, store,
   *     addTree(plant, def), paint(x, z, r, colour) for the map, and on(event, data)}.
   * Events: 'unlock' (species index), 'plot' ({n, x, z, sp}: a species got established, n species there now).
   */
  constructor(o) {
    Object.assign(this, o);
    this.nx = Math.ceil((o.b.maxX - o.b.minX) / PLOT); this.nz = Math.ceil((o.b.maxZ - o.b.minZ) / PLOT);
    this.cap = o.phone ? 16000 : 30000; this.nearR = o.phone ? 55 : 80; this.nearCap = o.phone ? 700 : 1700; this.woodyCap = o.phone ? 220 : 400;
    this.u = { uT: { value: 0 }, uB: { value: new THREE.Vector4() } };
    this.sow = false; this.sel = -1;   // sel: the species in the board's capsule, -1 = empty
    this.dist = 0; this.nextWoody = 0;
    // plots that are mostly water do not count toward the balance
    this.land = Array.from({ length: this.nx * this.nz }, (_, k) => { let n = 0; for (let a = 0; a < 6; a++) for (let c = 0; c < 6; c++) if (this.soil(o.b.minX + ((k % this.nx) + (a + 0.5) / 6) * PLOT, o.b.minZ + (Math.floor(k / this.nx) + (c + 0.5) / 6) * PLOT)) n++; return n >= 12; });
    this.landN = this.land.filter(Boolean).length || 1;
    this.build(); this.clear();
  }

  build() {
    this.small = new Map(); this.woody = new Map();
    for (const i of FLOWERS) {
      const src = flowerGeometry(PLANTS[i], i), g = new THREE.InstancedBufferGeometry();
      g.setAttribute('position', src.attributes.position); g.setAttribute('color', src.attributes.color);
      g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(src.attributes.position.count * 3).map((_, k) => (k % 3 === 1 ? 1 : 0)), 3));
      const at = new THREE.InstancedBufferAttribute(new Float32Array(this.nearCap * 4), 4).setUsage(THREE.DynamicDrawUsage); g.setAttribute('aAt', at); g.instanceCount = 0;
      const m = new THREE.Mesh(g, plantMaterial({ uT: this.u.uT, uB: this.u.uB, uGrow: { value: PLANTS[i].grow }, uFar: { value: this.nearR } }));
      m.frustumCulled = false; m.receiveShadow = true; m.visible = false; g._own = true; this.parent.add(m); this.small.set(i, { m, at });
    }
    PLANTS.forEach((p, i) => {
      const w = WOODY[p.id]; if (!w) return;
      const mk = (geo, mat) => { const m = new THREE.InstancedMesh(geo, mat, this.woodyCap); m.count = 0; m.visible = false; m.frustumCulled = false; m.castShadow = m.receiveShadow = true; if (geo === w.crown) m.setColorAt(0, _c.setHex(0xffffff)); this.parent.add(m); return m; };
      this.woody.set(i, { def: w, n: 0, free: [], trunk: w.trunk ? mk(w.trunk, w.birch ? this.mats.birch : this.mats.trunk) : null, crown: mk(w.crown, this.mats.leaf), dots: w.dots ? mk(w.dots, new THREE.MeshLambertMaterial({ color: w.dotCol, flatShading: true })) : null });
    });
  }

  clear() {
    this.plots = Array.from({ length: this.nx * this.nz }, () => []);
    this.count = new Uint16Array(this.nx * this.nz * NS); this.kinds = new Uint8Array(this.nx * this.nz);
    this.gw = Math.ceil(this.b.maxX - this.b.minX); this.gh = Math.ceil(this.b.maxZ - this.b.minZ);
    this.cell = new Map();            // one small plant per square metre: cell -> plant
    this.all = []; this.growing = []; this.points = 0; this.open = PLANTS.filter((p) => !p.need).length;
    this.dirty = false; this.redraw = true; this.lastX = 1e9; this.lastZ = 1e9; this.tick = 0; this.saveT = 0;
    for (const w of this.woody.values()) { w.n = 0; w.free = []; for (const m of [w.trunk, w.crown, w.dots]) if (m) { m.count = 0; m.visible = false; } }
  }

  plotAt(x, z) { const i = Math.floor((x - this.b.minX) / PLOT), j = Math.floor((z - this.b.minZ) / PLOT); return i < 0 || j < 0 || i >= this.nx || j >= this.nz ? -1 : j * this.nx + i; }
  /** Is there ground to grow on here? Not in the lake. */
  soil(x, z) { const k = this.grass.idx(x, z); return k >= 0 && this.grass.data[k * 4] > 0; }
  cellAt(x, z) { return Math.floor(z - this.b.minZ) * this.gw + Math.floor(x - this.b.minX); }
  mown(x, z) { const k = this.grass.idx(x, z); if (k < 0) return false; const v = this.grass.data[k * 4]; return v > 0 && v <= MOWN; }

  /** Opens the ground (mows it) in a small circle and paints it with the plant's colour for the view from afar. */
  open_(x, z, r, sp, mow = true) {
    const G = this.grass, n = Math.ceil(r / CELL), i0 = Math.floor((x - G.x0) / CELL), j0 = Math.floor((z - G.z0) / CELL);
    for (let j = j0 - n; j <= j0 + n; j++) for (let i = i0 - n; i <= i0 + n; i++) {
      if (i < 0 || j < 0 || i >= G.w || j >= G.h || Math.hypot(i - i0, j - j0) * CELL > r) continue;
      const k = (j * G.w + i) * 4; if (!G.data[k] || (!mow && G.data[k] > MOWN)) continue;
      if (G.data[k] > MOWN) { G.data[k] = 11; G.data[k + 1] = Math.floor(Math.random() * 255); }
      G.data[k + 2] = 0; G.data[k + 3] = sp + 1; G.mark(i, j);
    }
    if (this.paint) this.paint(x, z, Math.max(1.1, r), PLANTS[sp].col);
  }

  /** Puts a plant in the ground. born: eco time (default now). Returns the plant or null if there is no room. */
  plant(sp, x, z, born = this.u.uT.value, quiet = false) {
    const b = this.b, p = PLANTS[sp], pi = this.plotAt(x, z);
    if (pi < 0 || x < b.minX + 2 || x > b.maxX - 2 || z < b.minZ + 2 || z > b.maxZ - 2 || !this.soil(x, z)) return null;
    if (this.all.length >= this.cap && (quiet || !this.thin())) return null;
    const q = { sp, x, z, y: this.hAt(x, z), born, plot: pi, grown: false, alive: true };
    if (p.kind === 'flower') {
      const c = this.cellAt(x, z), old = this.cell.get(c);
      if (old) { if (old.sp === sp || (!quiet && Math.random() < 0.55)) return null; this.remove(old); }   // sowing over another species mixes the two
      this.cell.set(c, q); q.c = c; this.open_(x, z, 0.6, sp, quiet);   // the player's own seeds stay inside the mown strip
    } else {
      const W = this.woody.get(sp), gap = p.kind === 'tree' ? 4.2 : 2.2;
      if (this.nearWoody(x, z, gap) || (Math.abs(x) < 7 && z > -12 && z < 34)) return null;   // the start stays open
      const slot = W.free.length ? W.free.pop() : W.n < this.woodyCap ? W.n++ : -1; if (slot < 0) return null;
      const d = W.def, r = () => Math.random();
      q.slot = slot; q.s = d.size[0] + (d.size[1] - d.size[0]) * r(); q.ry = r() * 6.28; q.col = d.cols[Math.floor(r() * d.cols.length)];
      this.open_(x, z, p.kind === 'tree' ? 1.4 : 1, sp);
      for (const m of [W.trunk, W.crown, W.dots]) if (m) { m.count = W.n; m.visible = true; }
      W.crown.setColorAt(slot, _c.setHex(q.col)); W.crown.instanceColor.needsUpdate = true; this.pose(q, 0.001);
    }
    q.i = this.all.length; this.all.push(q); this.plots[pi].push(q); this.growing.push(q); this.dirty = true;
    if (Math.abs(x - this.lastX) < this.nearR + 8 && Math.abs(z - this.lastZ) < this.nearR + 8) this.redraw = true;
    return q;
  }

  /** The landscape is full: takes away one small plant where they stand densest, to make room for a new one. */
  thin() {
    let best = null, bn = 60;
    for (let k = 0; k < 24; k++) { const q = this.all[Math.floor(Math.random() * this.all.length)], n = this.plots[q.plot].length; if (q.slot === undefined && n > bn) { best = q; bn = n; } }
    if (best) this.remove(best); return !!best;
  }

  nearWoody(x, z, gap) {
    for (const [dx, dz] of [[0, 0], [gap, 0], [-gap, 0], [0, gap], [0, -gap]]) { const i = this.plotAt(x + dx, z + dz); if (i < 0) continue; for (const q of this.plots[i]) if (q.slot !== undefined && Math.hypot(q.x - x, q.z - z) < gap) return true; }
    return false;
  }

  remove(q) {
    if (!q.alive) return; q.alive = false;
    const last = this.all.pop(); if (last !== q) { this.all[q.i] = last; last.i = q.i; }
    const L = this.plots[q.plot]; L[L.indexOf(q)] = L[L.length - 1]; L.pop();
    if (q.c !== undefined) this.cell.delete(q.c);
    if (q.slot !== undefined) { this.pose(q, 0); this.woody.get(q.sp).free.push(q.slot); }
    if (q.grown) this.tally(q, -1);
    this.dirty = this.redraw = true;
  }

  /** Counts a grown plant in or out of its plot and updates the points. */
  tally(q, d) {
    const k = q.plot * NS + q.sp, need = ESTABLISHED[PLANTS[q.sp].kind], had = this.count[k] >= need; this.count[k] += d;
    const has = this.count[k] >= need; if (had === has) return 0;
    const n0 = this.kinds[q.plot], n1 = (this.kinds[q.plot] = n0 + (has ? 1 : -1)); this.points += worth(n1) - worth(n0);
    return has ? n1 : 0;
  }

  pose(q, g) {
    const W = this.woody.get(q.sp), d = W.def, s = q.s, e = g * g * (3 - 2 * g), t = Math.min(1, e * 1.15);
    if (W.trunk) { const a = d.ts(s); _d.position.set(q.x, q.y - 0.05, q.z); _d.rotation.set(0, 0, 0); _d.scale.set(a[0] * e, a[1] * t, a[2] * e); _d.updateMatrix(); W.trunk.setMatrixAt(q.slot, _d.matrix); W.trunk.instanceMatrix.needsUpdate = true; }
    const c = d.cs(s); _d.position.set(q.x, q.y + d.cy * s * t, q.z); _d.rotation.set(0, q.ry, 0); _d.scale.set(c[0] * e, c[1] * e, c[2] * e); _d.updateMatrix();
    W.crown.setMatrixAt(q.slot, _d.matrix); W.crown.instanceMatrix.needsUpdate = true;
    if (W.dots) { const f = Math.max(0, (g - 0.75) * 4); _d.scale.multiplyScalar(f > 0 ? 0.9 + 0.1 * f : 0); _d.updateMatrix(); W.dots.setMatrixAt(q.slot, _d.matrix); W.dots.instanceMatrix.needsUpdate = true; }
  }

  /** The board passes at (x,z), direction (fx,fz), half width hw, having moved ds metres: sow what is chosen. Returns seeds sown, or -1 on unmown ground. */
  sowAt(x, z, fx, fz, ds, hw) {
    if (this.sel < 0) return 0;
    this.dist += ds; if (this.dist < 0.4) return 0;
    const step = this.dist; this.dist = 0;
    const kind = PLANTS[this.sel].kind; let n = 0;
    if (![0, 0.5, -0.5].some((a) => this.mown(x + fz * a, z - fx * a))) return -1;
    if (kind === 'flower') {
      for (let k = 0; k < Math.min(6, Math.ceil(step / 0.4)); k++) { const a = (Math.random() - 0.5) * 2 * hw, l = -Math.random() * step, X = x + fz * a + fx * l, Z = z - fx * a + fz * l; if (this.mown(X, Z) && this.plant(this.sel, X, Z)) n++; }
    } else {
      this.nextWoody -= step; if (this.nextWoody > 0) return 0;
      // beside the track, never in it: left and right in turn
      this.side = -(this.side || 1); const a = this.side * (kind === 'tree' ? 2.4 + Math.random() * 1.6 : 1.7 + Math.random() * 1.2);
      if (this.plant(this.sel, x + fz * a, z - fx * a)) { n = 1; this.nextWoody = kind === 'tree' ? 7 : 3.2; } else this.nextWoody = 1.5;
    }
    return n;
  }

  /**
   * The blades cut what is sown too: everything small under the board, saplings as well; bushes only at bushes speed.
   * Grown trees are obstacles and handled by the game. What was sown in the last seconds is spared, because it
   * lies under the tail of the board. fn(plant, species) is called for each.
   */
  cutPlants(x, z, fx, fz, hw, hl, bushes, fn) {
    const T = this.u.uT.value, seen = new Set();
    for (const [a, b] of [[0, 0], [2, 2], [2, -2], [-2, 2], [-2, -2]]) {
      const pi = this.plotAt(x + a, z + b); if (pi < 0 || seen.has(pi)) continue; seen.add(pi);
      for (const q of this.plots[pi].slice()) {
        const p = PLANTS[q.sp], dx = q.x - x, dz = q.z - z, m = p.kind === 'bush' ? q.s * 0.7 : 0.15;
        if (Math.abs(dx * fx + dz * fz) > hl + m || Math.abs(dx * fz - dz * fx) > hw + m || T - q.born < 1.5) continue;
        if (p.kind === 'tree' ? q.grown : p.kind === 'bush' && !bushes) continue;
        fn(q, p); this.bare(q); this.remove(q);
      }
    }
  }

  /** The ground where a plant stood is lawn again, on the ground and on the map. */
  bare(q) {
    const G = this.grass;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const k = G.idx(q.x + a * CELL, q.z + b * CELL); if (k >= 0 && G.data[k * 4 + 3] === q.sp + 1) { G.data[k * 4 + 3] = 0; G.mark(k % G.w, Math.floor(k / G.w)); } }
    if (this.paint) this.paint(q.x, q.z, 1.2, '#7db455');
  }

  /** Where three or more species grow together, they spread by themselves. */
  spread() {
    if (!this.all.length || this.all.length > this.cap * 0.6) return;
    const q = this.all[Math.floor(Math.random() * this.all.length)], n = this.kinds[q.plot];
    if (!q.grown || n < 3) return;
    const small = q.slot === undefined; if (!small && Math.random() > 0.05) return;
    const a = Math.random() * 6.28, d = small ? 1 + Math.random() * 2.6 : 5 + Math.random() * 5;
    const x = q.x + Math.cos(a) * d, z = q.z + Math.sin(a) * d, to = this.plotAt(x, z);
    // only into plots the player has begun, and never so dense that the grass disappears
    // bushes and trees never seed themselves in or right beside a mown track
    if (!small && [[0, 0], [2.5, 0], [-2.5, 0], [0, 2.5], [0, -2.5]].some(([u, v]) => this.mown(x + u, z + v))) return;
    if (to >= 0 && this.kinds[to] && this.plots[to].length < 170) this.plant(q.sp, x, z, undefined, true);
  }

  setSel(i) { if (i >= 0 && i < this.open) { this.sel = i; this.dirty = true; } }

  update(dt, P, moving) {
    const T = (this.u.uT.value += dt); this.u.uB.value.set(P.x, P.z, moving, this.u.uB.value.w);
    // growing up
    for (let i = this.growing.length - 1; i >= 0; i--) {
      const q = this.growing[i], g = Math.min(1, (T - q.born) / PLANTS[q.sp].grow);
      if (q.alive && q.slot !== undefined) this.pose(q, Math.max(0.001, g));
      if (q.alive && g < 1) continue;
      // a tree turns solid when grown, but never on top of the rider
      if (q.alive && PLANTS[q.sp].kind === 'tree' && Math.hypot(q.x - P.x, q.z - P.z) < 3) continue;
      this.growing[i] = this.growing[this.growing.length - 1]; this.growing.pop();
      if (q.alive) this.mature(q);
    }
    this.tick += dt; while (this.tick > 0.08) { this.tick -= 0.08; this.spread(); }
    if (this.redraw || Math.hypot(P.x - this.lastX, P.z - this.lastZ) > 7) this.refresh(P.x, P.z);
  }

  mature(q, quiet) {
    q.grown = true; const n = this.tally(q, 1);
    if (PLANTS[q.sp].kind === 'tree') this.addTree(q, WOODY[PLANTS[q.sp].id]);
    if (quiet) return;
    if (n) { this.on('plot', { n, x: q.x, z: q.z, sp: q.sp }); while (this.open < NS && this.points >= PLANTS[this.open].need) this.on('unlock', this.open++); }
  }

  /** Fills the small-plant meshes with what stands near the player. */
  refresh(x, z) {
    this.redraw = false; this.lastX = x; this.lastZ = z; const R = this.nearR + 7, n = new Map(FLOWERS.map((i) => [i, 0]));
    const i0 = Math.max(0, Math.floor((x - R - this.b.minX) / PLOT)), i1 = Math.min(this.nx - 1, Math.floor((x + R - this.b.minX) / PLOT)), j0 = Math.max(0, Math.floor((z - R - this.b.minZ) / PLOT)), j1 = Math.min(this.nz - 1, Math.floor((z + R - this.b.minZ) / PLOT));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) for (const q of this.plots[j * this.nx + i]) {
      if (q.slot !== undefined) continue; const dx = q.x - x, dz = q.z - z; if (dx * dx + dz * dz > R * R) continue;
      const k = n.get(q.sp); if (k >= this.nearCap) continue; this.small.get(q.sp).at.setXYZW(k, q.x, q.y, q.z, q.born); n.set(q.sp, k + 1);
    }
    for (const [i, { m, at }] of this.small) { const k = n.get(i); m.geometry.instanceCount = k; m.visible = k > 0; if (k) { at.clearUpdateRanges(); at.addUpdateRange(0, k * 4); at.needsUpdate = true; } }
  }

  // ---------- saving: plants (5 bytes each) and mown ground (run lengths), in the browser
  save() {
    if (!this.dirty) return true;
    const A = new Uint8Array(this.all.length * 5), b = this.b;
    this.all.forEach((q, i) => { const x = Math.floor((q.x - b.minX) * 16), z = Math.floor((q.z - b.minZ) * 16); A[i * 5] = q.sp; A[i * 5 + 1] = x & 255; A[i * 5 + 2] = x >> 8; A[i * 5 + 3] = z & 255; A[i * 5 + 4] = z >> 8; });
    const D = this.grass.data, runs = []; let on = 0, len = 0; const put = (v) => { while (v > 127) { runs.push((v & 127) | 128); v >>>= 7; } runs.push(v); };
    for (let k = 0; k < D.length; k += 4) { const m = D[k] > 0 && D[k] <= MOWN ? 1 : 0; if (m === on) len++; else { put(len); on = m; len = 1; } } put(len);
    this.store.set(SAVE, JSON.stringify({ v: 1, open: this.open, sel: this.sel, plants: b64(A), mown: b64(Uint8Array.from(runs)) }));
    this.dirty = false; return true;
  }

  load() {
    let s; try { s = JSON.parse(this.store.get(SAVE) || 'null'); } catch (e) { s = null; } if (!s || s.v !== 1) return false;
    try {
      const D = this.grass.data, R = unb64(s.mown); let k = 0, on = 0;
      for (let i = 0; i < R.length;) { let v = 0, sh = 0, c; do { c = R[i++]; v |= (c & 127) << sh; sh += 7; } while (c & 128); if (on) for (let q = 0; q < v; q++) if (D[(k + q) * 4]) { D[(k + q) * 4] = 11; } k += v; on ^= 1; }
      const A = unb64(s.plants), b = this.b;
      for (let i = 0; i + 4 < A.length; i += 5) { if (A[i] >= NS) continue; const q = this.plant(A[i], b.minX + ((A[i + 1] | (A[i + 2] << 8)) + 0.5) / 16, b.minZ + ((A[i + 3] | (A[i + 4] << 8)) + 0.5) / 16, -1000, true); if (q) this.mature(q, true), q.slot !== undefined && this.pose(q, 1); }
      this.growing = []; this.open = Math.min(NS, Math.max(this.open, s.open | 0)); while (this.open < NS && this.points >= PLANTS[this.open].need) this.open++;
      this.sel = Number.isInteger(s.sel) && s.sel < this.open ? s.sel : -1;
      this.grass.dirty = null; this.grass.tex.clearUpdateRanges(); this.grass.tex.needsUpdate = true; this.dirty = false; return true;
    } catch (e) { console.warn('hoverklipp: the saved landscape could not be read', e); return false; }
  }
  /** Starts over with nothing but grass. */
  static forget(store) { store.set(SAVE, ''); }

  /** How far the field is from monoculture to balance, 0-100: a plot is in balance with five species. */
  balance() { let s = 0; this.kinds.forEach((k, i) => { if (this.land[i]) s += Math.min(1, k / 5); }); return (100 * s) / this.landN; }

  /** What the menu and the HUD show. */
  stats() { const n = new Set(this.all.map((q) => q.sp)).size, next = PLANTS[this.open]; return { species: n, points: this.points, plants: this.all.length, plots: this.kinds.reduce((a, k) => a + (k >= 3 ? 1 : 0), 0), total: this.landN, next: next || null, from: this.open ? PLANTS[this.open - 1].need : 0 }; }
}
const _d = new THREE.Object3D(), _c = new THREE.Color();
