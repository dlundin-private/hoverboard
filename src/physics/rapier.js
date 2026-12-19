// Rapier-fysik: brädan är en riktig kropp som bärs av fyra svävfjädrar,
// hinder är fasta kroppar och det man skär av blir lösa kroppar.
import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';

export const GRAVITY = 9.81;
export const MASS = 85;          // åkare + bräda, kg
export const HOVER = 0.42;       // svävhöjd vid vila, m
export const JUMP_V = 5.6;       // uppåtfart vid hopp, m/s (topp ca 1,6 m)
export const DRAG = 0.45;        // luftmotstånd för en åkare, F = ½·ρ·CdA·v² ≈ 0,45·v²
const ROLL = 0.04;               // svävfriktion (linjär), 1/s: en svävbräda glider långt
const ACC = 17;                  // motorns acceleration från stillastående, m/s²
const GRIP = 5;                  // sidogrepp på marken, 1/s
const SPRING_HZ = 3.2, SPRING_ZETA = 0.55;
const RAY_LEN = 1.6;
const RAY_UP = 0.6;              // strålarna börjar så här högt över brädan, så att de ser en ramp även när kanten nuddar den

// kollisionsgrupper: medlemskap i övre 16 bitar, filter i nedre
const G_WORLD = 0x0001, G_BOARD = 0x0002, G_DEBRIS = 0x0004;
const grp = (member, filter) => (member << 16) | filter;
const GROUP_WORLD = grp(G_WORLD, 0xffff);
const GROUP_BOARD = grp(G_BOARD, G_WORLD | G_BOARD);
const GROUP_DEBRIS = grp(G_DEBRIS, G_WORLD | G_DEBRIS);

let ready = false;
export async function initPhysics() {
  if (ready) return;
  await RAPIER.init();
  ready = true;
}
export const physicsReady = () => ready;

const S = {
  world: null, body: null, col: null, shape: null,
  corners: [], wasGrounded: true, gy: 0,
  normal: new THREE.Vector3(0, 1, 0),
  debris: [], trees: [], cutMap: new Map(),
};

const _q = new THREE.Quaternion(), _up = new THREE.Vector3(), _fwd = new THREE.Vector3(), _right = new THREE.Vector3();
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _p = new THREE.Vector3(), _r = new THREE.Vector3(), _n = new THREE.Vector3();
const _a = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const v3 = (v) => ({ x: v.x, y: v.y, z: v.z });

// ---------- värld

/**
 * Bygger fysikvärlden för en spelvärld.
 * terrain (valfri): {nx, nz, minX, maxX, minZ, maxZ, heights: Float32Array (radvis i z, nx·nz)}
 */
export function buildPhysics(W, terrain) {
  if (S.world) S.world.free();
  for (const d of S.debris) d.mesh.parent && d.mesh.parent.remove(d.mesh);
  for (const t of S.trees) t.g.parent && t.g.parent.remove(t.g);
  S.debris = []; S.trees = []; S.cutMap = new Map();
  const world = new RAPIER.World({ x: 0, y: -GRAVITY, z: 0 });
  S.world = world;

  // mark
  if (terrain) {
    // Rapier-heightfield: (nrows+1)×(ncols+1) höjder lagrade kolumnvis,
    // rader längs z och kolumner längs x: index = i·(nrows+1) + j
    const nrows = terrain.nz - 1, ncols = terrain.nx - 1;
    const h = new Float32Array(terrain.nx * terrain.nz);
    for (let i = 0; i < terrain.nx; i++) for (let j = 0; j < terrain.nz; j++) h[i * terrain.nz + j] = terrain.heights[j * terrain.nx + i];
    const sx = terrain.maxX - terrain.minX, sz = terrain.maxZ - terrain.minZ;
    const desc = RAPIER.ColliderDesc.heightfield(nrows, ncols, h, { x: sx, y: 1, z: sz })
      .setTranslation((terrain.minX + terrain.maxX) / 2, 0, (terrain.minZ + terrain.maxZ) / 2)
      .setFriction(0.6).setCollisionGroups(GROUP_WORLD);
    world.createCollider(desc);
  } else {
    world.createCollider(RAPIER.ColliderDesc.cuboid(4000, 1, 4000).setTranslation(0, -1, 0).setFriction(0.6).setCollisionGroups(GROUP_WORLD));
  }

  // kanter runt världen
  const m = 9, x0 = W.minX - m, x1 = W.maxX + m, z0 = W.minZ - m, z1 = W.maxZ + m;
  const wall = (cx, cz, hx, hz) => world.createCollider(RAPIER.ColliderDesc.cuboid(hx, 40, hz).setTranslation(cx, 0, cz).setCollisionGroups(GROUP_WORLD).setFriction(0.1));
  wall(x0 - 1, (z0 + z1) / 2, 1, (z1 - z0) / 2 + 2); wall(x1 + 1, (z0 + z1) / 2, 1, (z1 - z0) / 2 + 2);
  wall((x0 + x1) / 2, z0 - 1, (x1 - x0) / 2 + 2, 1); wall((x0 + x1) / 2, z1 + 1, (x1 - x0) / 2 + 2, 1);

  for (const o of W.obs) addObstacle(o, W);

  // brädan
  const bd = RAPIER.RigidBodyDesc.dynamic().setCcdEnabled(true).setAngularDamping(0.8).setCanSleep(false);
  S.body = world.createRigidBody(bd);
  S.col = null; S.shape = null;
}

function baseY(o, W) { return W.heightAt ? W.heightAt(o.cx ?? o.x ?? (o.x0 + o.x1) / 2, o.cz ?? o.z ?? (o.z0 + o.z1) / 2) : 0; }

function addObstacle(o, W) {
  if (!o.h || o.t === 'bed') return;
  let desc;
  const y0 = o.y0 ?? baseY(o, W);
  if (o.t === 'b') {
    desc = RAPIER.ColliderDesc.cuboid((o.x1 - o.x0) / 2, o.h / 2, (o.z1 - o.z0) / 2)
      .setTranslation((o.x0 + o.x1) / 2, y0 + o.h / 2, (o.z0 + o.z1) / 2);
  } else if (o.t === 'c') {
    const hh = Math.min(o.h, 8) / 2;
    desc = RAPIER.ColliderDesc.cylinder(hh, o.r).setTranslation(o.x, y0 + hh, o.z);
  } else if (o.t === 'o') {
    const ry = Math.atan2(o.sn, o.cs);
    _q.setFromAxisAngle(UP, ry);
    desc = RAPIER.ColliderDesc.cuboid(o.hl, o.h / 2, o.hw).setTranslation(o.cx, y0 + o.h / 2, o.cz)
      .setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w });
  } else if (o.t === 'r') {
    const v = new Float32Array(o.verts), idx = new Uint32Array(v.length / 3); for (let i = 0; i < idx.length; i++) idx[i] = i;
    desc = RAPIER.ColliderDesc.trimesh(v, idx);
  } else if (o.t === 'p') {
    desc = prismCollider(o.pts, y0 - 0.5, y0 + o.h);
  }
  if (!desc) return;
  desc.setFriction(0.1).setRestitution(0.3).setCollisionGroups(GROUP_WORLD);
  // häckar och buskar är mjuka: de studsar inte tillbaka
  if (o.kind === 'hedge' || o.kind === 'bush') desc.setRestitution(0).setFriction(0.4);
  if (o.t === 'r') desc.setRestitution(0).setFriction(0.15);
  o._col = S.world.createCollider(desc);
  if (o.kind) S.cutMap.set(o._col.handle, o);
}

// stående prisma av en polygon [x0,z0,x1,z1,...] som triangelnät
function prismCollider(pts, yb, yt) {
  const n = pts.length / 2; if (n < 3) return null;
  const verts = new Float32Array(n * 2 * 3), idx = [];
  for (let i = 0; i < n; i++) {
    verts.set([pts[i * 2], yb, pts[i * 2 + 1]], i * 3);
    verts.set([pts[i * 2], yt, pts[i * 2 + 1]], (n + i) * 3);
  }
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; idx.push(i, j, n + j, i, n + j, n + i); }
  const contour = []; for (let i = 0; i < n; i++) contour.push(new THREE.Vector2(pts[i * 2], pts[i * 2 + 1]));
  for (const t of THREE.ShapeUtils.triangulateShape(contour, [])) idx.push(n + t[0], n + t[1], n + t[2], t[0], t[2], t[1]);
  return RAPIER.ColliderDesc.trimesh(verts, new Uint32Array(idx));
}

/** Markhöjd enligt fysiken (för tester). */
export function groundAt(x, z) {
  const hit = S.world.castRay(new RAPIER.Ray({ x, y: 500, z }, { x: 0, y: -1, z: 0 }), 1000, true, undefined, G_WORLD << 16 | G_WORLD);
  return hit ? 500 - hit.timeOfImpact : null;
}

/** Tar bort ett skuret hinder ur fysiken. */
export function removeObstacle(o) {
  if (o._col && S.world) { S.cutMap.delete(o._col.handle); S.world.removeCollider(o._col, true); o._col = null; }
}

// ---------- brädan

/** Ställer brädan på plats, med form {hw, hl}. gy = markhöjd. */
export function placeBoard(x, z, h, shape, gy = 0) {
  const b = S.body;
  if (S.shape !== shape) {
    if (S.col) S.world.removeCollider(S.col, false);
    const cd = RAPIER.ColliderDesc.roundCuboid(shape.hw - 0.06, 0.02, shape.hl - 0.06, 0.06).setMass(MASS)
      .setFriction(0.15).setRestitution(0.35).setCollisionGroups(GROUP_BOARD)
      .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);
    S.col = S.world.createCollider(cd, b);
    S.shape = shape;
    const cx = shape.hw * 0.85, cz = shape.hl * 0.8;
    S.corners = [[cx, cz], [-cx, cz], [cx, -cz], [-cx, -cz]].map(([x, z]) => new THREE.Vector3(x, 0, z));
  }
  _q.setFromAxisAngle(UP, h);
  b.setTranslation({ x, y: gy + HOVER, z }, true);
  b.setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w }, true);
  b.setLinvel({ x: 0, y: 0, z: 0 }, true); b.setAngvel({ x: 0, y: 0, z: 0 }, true);
  S.wasGrounded = true; S.gy = gy;
}

/** Sätter brädans fart i sidled (x, z) men behåller den lodräta. */
export function setPlanarVel(vx, vz) {
  const v = S.body.linvel(); S.body.setLinvel({ x: vx, y: v.y, z: vz }, true);
}

/**
 * Ett fysiksteg för brädan. Returnerar läget att spegla in i spelarens P.
 * ctl: {thr, steer, jump, boosting, top (toppfartsbonus), bTop, turn}
 */
export function stepBoard(dt, ctl, out) {
  const b = S.body, world = S.world;
  const t = b.translation(), rq = b.rotation(), lv = b.linvel(), av = b.angvel();
  _q.set(rq.x, rq.y, rq.z, rq.w);
  _up.set(0, 1, 0).applyQuaternion(_q); _fwd.set(0, 0, 1).applyQuaternion(_q);
  _v.set(lv.x, lv.y, lv.z); _w.set(av.x, av.y, av.z);

  // svävfjädrar
  const kTot = MASS * (2 * Math.PI * SPRING_HZ) ** 2, k = kTot / 4;
  const c = 2 * SPRING_ZETA * Math.sqrt(kTot * MASS) / 4;
  const rest = HOVER + (MASS * GRAVITY) / kTot;
  let hits = 0, gsum = 0; _n.set(0, 0, 0);
  const down = { x: -_up.x, y: -_up.y, z: -_up.z };
  // främre strålarna tittar en bit framåt i farten, så att fjädrarna hinner lyfta inför en ramp
  const ahead = Math.min(0.9, Math.max(0, _v.dot(_fwd)) * 0.035);
  for (const corner of S.corners) {
    _r.copy(corner).applyQuaternion(_q); _p.set(t.x + _r.x, t.y + _r.y, t.z + _r.z);
    const o = corner.z > 0 ? ahead : 0;
    const org = { x: _p.x + _up.x * RAY_UP + _fwd.x * o, y: _p.y + _up.y * RAY_UP + _fwd.y * o, z: _p.z + _up.z * RAY_UP + _fwd.z * o };
    const hit = world.castRayAndGetNormal(new RAPIER.Ray(org, down), RAY_LEN + RAY_UP, false, undefined, undefined, S.col, b);
    if (!hit) continue;
    const d = hit.timeOfImpact - RAY_UP;
    if (d < rest + 0.25) {
      hits++; _n.x += hit.normal.x; _n.y += hit.normal.y; _n.z += hit.normal.z;
      // fart i fästpunkten längs brädans uppåtriktning
      _a.copy(_w).cross(_r).add(_v);
      const vu = _a.dot(_up);
      const F = Math.max(0, k * (rest - d) - c * vu);
      b.applyImpulseAtPoint({ x: _up.x * F * dt, y: _up.y * F * dt, z: _up.z * F * dt }, v3(_p), true);
    }
    gsum += _p.y - _up.y * d;
  }
  const grounded = hits >= 2;
  if (hits) _n.normalize(); else _n.copy(UP);
  S.normal.copy(_n);
  const gy = hits ? gsum / Math.max(1, hits) : S.gy;
  // markhöjd även i luften: stråle rakt ner från mitten
  let groundY = gy;
  {
    const hit = world.castRay(new RAPIER.Ray({ x: t.x, y: t.y, z: t.z }, { x: 0, y: -1, z: 0 }), 60, true, undefined, undefined, S.col, b);
    groundY = hit ? t.y - hit.timeOfImpact : S.gy;
  }
  S.gy = groundY;

  // riktningar i markplanet
  const n = grounded ? _n : UP;
  const f = _fwd.clone().addScaledVector(n, -_fwd.dot(n)).normalize();
  _right.copy(f).cross(n).normalize(); // höger i brädans färdriktning
  const fs = _v.dot(f), lat = _v.dot(_right), sp = Math.hypot(_v.x, _v.z);

  // gas, broms, boost
  const base = 24 + ctl.top;
  let F = 0;
  // Motorn: orkar mindre ju närmare toppfarten (som en elmotor) och ger inget över den.
  // Utan gas verkar bara luftmotstånd och lite svävfriktion, så brädan glider.
  const need = (v) => DRAG * v * v + ROLL * MASS * v;
  const vf = Math.max(0, fs);
  if (ctl.thr > 0 || ctl.boosting) {
    const vtop = ctl.boosting ? base + ctl.bTop : base;
    const a0 = (ctl.thr > 0 ? ACC * ctl.thr : 0) + (ctl.boosting ? ctl.bAcc : 0);
    if (vf < vtop) F = need(vf) + MASS * a0 * (1 - vf / vtop);
  } else if (ctl.thr < 0) F = fs > 1 ? 28 * MASS * ctl.thr : (fs > -8 ? 9 * MASS * ctl.thr : 0);
  if (!grounded) F *= 0.15;
  let ix = f.x * F * dt, iy = f.y * F * dt, iz = f.z * F * dt;
  // luftmotstånd och svävfriktion
  const vm = _v.length();
  const roll = grounded ? ROLL * MASS : 0;
  ix -= (DRAG * vm + roll) * _v.x * dt; iz -= (DRAG * vm + roll) * _v.z * dt; iy -= DRAG * vm * _v.y * dt;
  // sidogrepp ger lite drift
  if (grounded) { const g = -MASS * lat * (1 - Math.exp(-GRIP * dt)); ix += _right.x * g; iy += _right.y * g; iz += _right.z * g; }
  b.applyImpulse({ x: ix, y: iy, z: iz }, true);

  // hopp
  let jumped = false;
  if (ctl.jump && grounded) {
    const v = b.linvel(); b.setLinvel({ x: v.x, y: Math.max(v.y, 0) + JUMP_V, z: v.z }, true); jumped = true;
  }

  // styrning: girhastighet runt markens normal
  const turn = 2.5 * ctl.turn * (0.35 + 0.65 * Math.min(1, Math.abs(fs) / 8)) * (fs < -0.5 ? -1 : 1) * (1 - 0.4 * Math.min(1, Math.max(0, (sp - 15) / 18)));
  const target = -ctl.steer * turn * (grounded ? 1 : 0.6);
  const wn = _w.dot(n);
  _w.addScaledVector(n, (target - wn) * Math.min(1, 12 * dt));
  // håll brädan rätt: vrid upp mot marknormalen (i luften mot lodrätt, svagare)
  const tgtUp = grounded ? _n : UP, kp = grounded ? 70 : 14, kd = grounded ? 14 : 5;
  const err = _a.copy(_up).cross(tgtUp);
  const wPerp = _p.copy(_w).addScaledVector(n, -_w.dot(n));
  _w.addScaledVector(err, kp * dt).addScaledVector(wPerp, -kd * dt);
  b.setAngvel(v3(_w), true);

  // steg
  const pre = b.linvel(), preW = b.angvel();
  world.timestep = dt;
  world.step();
  let post = b.linvel();
  // Skär det brädan verkligen rör vid (även med hörnet i en sväng). Räcker farten
  // tas hindret bort och farten från före krocken återställs; spelet drar sedan av förlusten.
  const cuts = [];
  if (ctl.canCut) {
    const preSp = Math.hypot(pre.x, pre.z);
    world.contactPairsWith(S.col, (c2) => {
      const o = S.cutMap.get(c2.handle); if (!o || cuts.includes(o)) return;
      let touch = false;
      world.contactPair(S.col, c2, (m) => { for (let i = 0; i < m.numContacts(); i++) if (m.contactDist(i) < 0.05) touch = true; });
      if (touch && ctl.canCut(o, preSp)) cuts.push(o);
    });
    if (cuts.length) {
      for (const o of cuts) removeObstacle(o);
      b.setLinvel(pre, true); b.setAngvel(preW, true); post = pre;
    }
  }
  const impact = cuts.length ? 0 : Math.hypot(post.x - pre.x, post.z - pre.z);

  // spegla ut
  const p2 = b.translation(), q2 = b.rotation();
  _q.set(q2.x, q2.y, q2.z, q2.w); _fwd.set(0, 0, 1).applyQuaternion(_q);
  out.x = p2.x; out.y = p2.y; out.z = p2.z;
  out.vx = post.x; out.vy = post.y; out.vz = post.z;
  out.h = Math.atan2(_fwd.x, _fwd.z);
  out.q.copy(_q);
  out.grounded = grounded; out.gy = S.gy;
  out.landed = grounded && !S.wasGrounded ? -pre.y : 0;
  out.jumped = jumped; out.impact = impact; out.cuts = cuts;
  S.wasGrounded = grounded;

  updateLoose(dt);
}

/** Fysik för lösa delar när brädan inte körs (meny, garage). */
export function stepIdle(dt) {
  if (!S.world) return;
  S.world.timestep = dt; S.world.step(); updateLoose(dt);
}

// ---------- fällda träd
// Medan trädet faller krockar det inte med brädan (annars kör man in i sitt eget träd).

/**
 * Ett träd faller som en riktig kropp. g är en THREE.Group med origo vid stammens fot.
 * dir: färdriktning (x, z), sp: fart. onLand anropas en gång när kronan slår i.
 */
export function spawnTree(g, t, dirx, dirz, sp, onLand) {
  const y0 = g.position.y;
  const bd = RAPIER.RigidBodyDesc.dynamic().setTranslation(t.x, y0, t.z)
    .setLinvel(dirx * sp * 0.15, 0, dirz * sp * 0.15)
    .setAngvel({ x: dirz * (0.5 + sp * 0.04), y: 0, z: -dirx * (0.5 + sp * 0.04) });
  const body = S.world.createRigidBody(bd);
  const s = t.s, trunkH = 2.2 * s;
  S.world.createCollider(RAPIER.ColliderDesc.cylinder(trunkH / 2, 0.22 * s).setTranslation(0, trunkH / 2, 0)
    .setDensity(600).setFriction(0.9).setCollisionGroups(GROUP_DEBRIS), body);
  S.world.createCollider(RAPIER.ColliderDesc.ball(1.6 * s).setTranslation(0, 3.7 * s, 0)
    .setDensity(25).setFriction(0.9).setRestitution(0.1).setCollisionGroups(GROUP_DEBRIS), body);
  S.trees.push({ g, body, t: 0, landed: false, onLand });
}

// ---------- avskurna bitar

const debrisGeo = new THREE.BoxGeometry(1, 1, 1);
const MAX_DEBRIS = 90;
/**
 * Lösa bitar som flyger av när något skärs. Krockar med världen men inte med brädan.
 * parent: THREE-grupp att lägga dem i. v: brädans fart.
 */
export function spawnDebris(parent, mat, x, y, z, n, size, vx, vz) {
  for (let k = 0; k < n; k++) {
    if (S.debris.length >= MAX_DEBRIS) killDebris(S.debris[0]);
    const sx = size[0] * (0.6 + Math.random() * 0.6), sy = size[1] * (0.6 + Math.random() * 0.6), sz = size[2] * (0.6 + Math.random() * 0.6);
    const mesh = new THREE.Mesh(debrisGeo, mat); mesh.scale.set(sx, sy, sz); parent.add(mesh);
    const bd = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(x + (Math.random() - 0.5) * 0.8, y + Math.random() * 0.5, z + (Math.random() - 0.5) * 0.8)
      .setLinvel(vx * (0.45 + Math.random() * 0.4) + (Math.random() - 0.5) * 3, 2 + Math.random() * 4, vz * (0.45 + Math.random() * 0.4) + (Math.random() - 0.5) * 3)
      .setAngvel({ x: (Math.random() - 0.5) * 14, y: (Math.random() - 0.5) * 14, z: (Math.random() - 0.5) * 14 })
      .setLinearDamping(0.3).setAngularDamping(0.5);
    const body = S.world.createRigidBody(bd);
    S.world.createCollider(RAPIER.ColliderDesc.cuboid(sx / 2, sy / 2, sz / 2).setDensity(300).setFriction(0.8).setRestitution(0.2)
      .setCollisionGroups(GROUP_DEBRIS), body);
    S.debris.push({ mesh, body, t: 0 });
  }
}
function killDebris(d) {
  const i = S.debris.indexOf(d); if (i >= 0) S.debris.splice(i, 1);
  if (d.body && S.world) S.world.removeRigidBody(d.body);
  d.mesh.parent && d.mesh.parent.remove(d.mesh);
}

function copyPose(obj, body) {
  const p = body.translation(), q = body.rotation();
  obj.position.set(p.x, p.y, p.z); obj.quaternion.set(q.x, q.y, q.z, q.w);
}

function updateLoose(dt) {
  for (let i = S.debris.length - 1; i >= 0; i--) {
    const d = S.debris[i]; d.t += dt;
    if (d.body) copyPose(d.mesh, d.body);
    if (d.t > 3.5) { const k = Math.max(0, 1 - (d.t - 3.5) / 0.6); d.mesh.scale.multiplyScalar(k > 0 ? 0.9 : 0); if (d.t > 4.1) killDebris(d); }
  }
  for (let i = S.trees.length - 1; i >= 0; i--) {
    const f = S.trees[i]; f.t += dt;
    if (f.body) {
      copyPose(f.g, f.body);
      if (!f.landed) {
        _up.set(0, 1, 0).applyQuaternion(f.g.quaternion);
        if (_up.y < 0.35 || f.t > 4) { f.landed = true; f.onLand && f.onLand(f.g.position, _up); }
      } else if (!f.solid && f.t > 2.2) {
        // när trädet ligger blir det ett hinder även för brädan
        f.solid = true;
        for (let c = 0; c < f.body.numColliders(); c++) f.body.collider(c).setCollisionGroups(GROUP_WORLD);
      }
      if (f.t > 8) { S.world.removeRigidBody(f.body); f.body = null; }
    } else {
      f.g.position.y -= dt * 0.7;
      if (f.t > 14) { f.g.parent && f.g.parent.remove(f.g); S.trees.splice(i, 1); }
    }
  }
}

/** Tar bort alla lösa delar (vid omstart av världen). */
export function clearLoose() {
  for (const d of [...S.debris]) killDebris(d);
  for (const f of S.trees) { if (f.body && S.world) S.world.removeRigidBody(f.body); f.g.parent && f.g.parent.remove(f.g); }
  S.trees = [];
}
