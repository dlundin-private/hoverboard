// Rapier physics: the board is a real body carried by four hover springs,
// obstacles are fixed bodies and whatever gets cut off becomes loose bodies.
import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';

export const GRAVITY = 9.81;
export const MASS = 85;          // rider + board, kg
export const HOVER = 0.42;       // hover height when riding, m
export const HOVER_IDLE = 0.16;  // standing still the board sinks low, so the rider can kick off the ground
export const JUMP_V = 5.6;       // upward speed when jumping, m/s (peak about 1.6 m)
export const DRAG = 0.45;        // air drag for a rider, F = ½·ρ·CdA·v² ≈ 0.45·v²
const ROLL = 0.04;               // hover friction (linear), 1/s: a hoverboard glides far
export const RIDE_MIN = 1.4;      // below this the board does not pull: the rider runs with it and jumps on (board/mount.js)
const A_LAT = 17;                // maximum lateral acceleration in a carve, m/s²
const ACC = 17;                  // motor acceleration from standstill, m/s²
const GRIP = 5;                  // lateral grip on the ground, 1/s
// stiff, critically damped hover springs: a tight, modern board, not a rowing boat
const SPRING_HZ = 5.5, SPRING_ZETA = 1.05;
// The feel of the board, adjustable while riding (?tune=1, see src/dev/tune.js). The constants above
// are the defaults; stepBoard reads these.
export const TUNE = {
  springHz: SPRING_HZ, springZeta: SPRING_ZETA, hover: HOVER, hoverIdle: HOVER_IDLE,
  acc: ACC, brake: 28, uphillAssist: 0.7, drag: DRAG, roll: ROLL, grip: GRIP, aLat: A_LAT,
  rideMin: RIDE_MIN, jumpV: JUMP_V, softKnock: 0.33,
  pump: 1.5, pumpUp: 2.5, dive: 9, keep: 14, hug: 9,             // pressing down: extra pull along the slope (x gravity), extra fall in the air (m/s²)
};
export const TUNE_DEFAULTS = { ...TUNE };
const RAY_LEN = 1.6;
const RAY_UP = 0.6;              // the rays start this high above the board, so they see a ramp even when the edge touches it

// collision groups: membership in the upper 16 bits, filter in the lower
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
  corners: [], wasGrounded: true, gy: 0, press: 0, airTime: 0, jumpAir: false, spinOk: false, jumpT: 0, flipOn: false, flipDir: 1, flipAxis: new THREE.Vector3(1, 0, 0), hov: 0.16, airUp: new THREE.Vector3(0, 1, 0),
  normal: new THREE.Vector3(0, 1, 0),
  debris: [], trees: [], cutMap: new Map(),
};

const _q = new THREE.Quaternion(), _up = new THREE.Vector3(), _fwd = new THREE.Vector3(), _right = new THREE.Vector3();
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _p = new THREE.Vector3(), _r = new THREE.Vector3(), _n = new THREE.Vector3();
const _a = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const v3 = (v) => ({ x: v.x, y: v.y, z: v.z });

// ---------- world

/**
 * Builds the physics world for a game world.
 * terrain (optional): {nx, nz, minX, maxX, minZ, maxZ, heights: Float32Array (row by row in z, nx·nz)}
 */
export function buildPhysics(W, terrain) {
  if (S.world) S.world.free();
  for (const d of S.debris) d.mesh.parent && d.mesh.parent.remove(d.mesh);
  for (const t of S.trees) t.g.parent && t.g.parent.remove(t.g);
  S.debris = []; S.trees = []; S.cutMap = new Map();
  const world = new RAPIER.World({ x: 0, y: -GRAVITY, z: 0 });
  S.world = world; rag = null;

  // ground
  if (terrain) {
    // Rapier heightfield: (nrows+1)×(ncols+1) heights stored column by column,
    // rows along z and columns along x: index = i·(nrows+1) + j
    const nrows = terrain.nz - 1, ncols = terrain.nx - 1;
    const h = new Float32Array(terrain.nx * terrain.nz);
    for (let i = 0; i < terrain.nx; i++) for (let j = 0; j < terrain.nz; j++) h[i * terrain.nz + j] = terrain.heights[j * terrain.nx + i];
    const sx = terrain.maxX - terrain.minX, sz = terrain.maxZ - terrain.minZ;
    const desc = RAPIER.ColliderDesc.heightfield(nrows, ncols, h, { x: sx, y: 1, z: sz })
      .setTranslation((terrain.minX + terrain.maxX) / 2, 0, (terrain.minZ + terrain.maxZ) / 2)
      .setFriction(0.6).setCollisionGroups(GROUP_WORLD);
    S.groundCol = world.createCollider(desc);
  } else {
    S.groundCol = world.createCollider(RAPIER.ColliderDesc.cuboid(4000, 1, 4000).setTranslation(0, -1, 0).setFriction(0.6).setCollisionGroups(GROUP_WORLD));
  }

  // walls around the world
  // last-resort walls well past the edge; the game pushes the board back softly before it gets here
  const m = 70, x0 = W.minX - m, x1 = W.maxX + m, z0 = W.minZ - m, z1 = W.maxZ + m;
  // tall enough to cover the whole terrain: on a mountain the ground can be hundreds of metres above zero
  let lo = 0, hi = 0; if (terrain) for (const v of terrain.heights) { if (v < lo) lo = v; if (v > hi) hi = v; }
  const wy = (lo + hi) / 2, whh = (hi - lo) / 2 + 60;
  const wall = (cx, cz, hx, hz) => world.createCollider(RAPIER.ColliderDesc.cuboid(hx, whh, hz).setTranslation(cx, wy, cz).setCollisionGroups(GROUP_WORLD).setFriction(0.1));
  wall(x0 - 1, (z0 + z1) / 2, 1, (z1 - z0) / 2 + 2); wall(x1 + 1, (z0 + z1) / 2, 1, (z1 - z0) / 2 + 2);
  wall((x0 + x1) / 2, z0 - 1, (x1 - x0) / 2 + 2, 1); wall((x0 + x1) / 2, z1 + 1, (x1 - x0) / 2 + 2, 1);

  // Obstacles get a collider only near the board (see activateNear): a place can have 18 000 of them,
  // and every collider costs time in each physics step even far away.
  S.W = W; S.grid = new Map(); S.active = new Set(); S.actAt = { x: 1e9, z: 1e9 };
  for (const o of W.obs) {
    o._gone = false; o._col = null;
    if (!o.h || o.t === 'bed') continue;
    const bb = obsBox(o); if (!bb) continue; o._bb = bb;
    for (let gj = Math.floor(bb[2] / CELL); gj <= Math.floor(bb[3] / CELL); gj++)
      for (let gi = Math.floor(bb[0] / CELL); gi <= Math.floor(bb[1] / CELL); gi++) {
        const k = gi + ',' + gj; let a = S.grid.get(k); if (!a) S.grid.set(k, (a = [])); a.push(o);
      }
  }

  // the board
  const bd = RAPIER.RigidBodyDesc.dynamic().setCcdEnabled(true).setAngularDamping(0.8).setCanSleep(false);
  S.body = world.createRigidBody(bd);
  S.col = null; S.shape = null;
}

const CELL = 32, ACT_R = 70, ACT_OUT = 95;   // grid cell, activation radius, release radius (m)
function obsBox(o) {
  if (o.x0 != null) return [o.x0, o.x1, o.z0, o.z1];
  if (o.t === 'c') return [o.x - o.r, o.x + o.r, o.z - o.r, o.z + o.r];
  const p = o.t === 'p' ? o.pts : null, v = o.t === 'r' ? o.verts : null;
  let a = 1e9, b = -1e9, c = 1e9, d = -1e9;
  if (p) for (let i = 0; i < p.length; i += 2) { a = Math.min(a, p[i]); b = Math.max(b, p[i]); c = Math.min(c, p[i + 1]); d = Math.max(d, p[i + 1]); }
  if (v) for (let i = 0; i < v.length; i += 3) { a = Math.min(a, v[i]); b = Math.max(b, v[i]); c = Math.min(c, v[i + 2]); d = Math.max(d, v[i + 2]); }
  return a < b ? [a, b, c, d] : null;
}
const boxDist = (bb, x, z) => Math.hypot(Math.max(bb[0] - x, 0, x - bb[1]), Math.max(bb[2] - z, 0, z - bb[3]));
/** Creates colliders for obstacles within ACT_R of (x, z) and removes those beyond ACT_OUT. Cheap when the board has not moved 8 m. */
export function activateNear(x, z, force) {
  if (!S.grid || !S.world) return;
  if (!force && Math.hypot(x - S.actAt.x, z - S.actAt.z) < 8) return;
  S.actAt.x = x; S.actAt.z = z;
  for (const o of S.active) if (o._gone || boxDist(o._bb, x, z) > ACT_OUT) { dropCollider(o); S.active.delete(o); }
  const g0 = Math.floor((x - ACT_R) / CELL), g1 = Math.floor((x + ACT_R) / CELL), h0 = Math.floor((z - ACT_R) / CELL), h1 = Math.floor((z + ACT_R) / CELL);
  for (let gj = h0; gj <= h1; gj++) for (let gi = g0; gi <= g1; gi++) {
    const a = S.grid.get(gi + ',' + gj); if (!a) continue;
    for (const o of a) if (!o._col && !o._gone && boxDist(o._bb, x, z) <= ACT_R) { addObstacle(o, S.W); if (o._col) S.active.add(o); }
  }
}
function dropCollider(o) { if (o._col && S.world) { S.cutMap.delete(o._col.handle); S.world.removeCollider(o._col, false); o._col = null; } }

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
  // hedges and bushes are soft: they do not bounce back
  if (o.kind === 'hedge' || o.kind === 'bush') desc.setRestitution(0).setFriction(0.4);
  // bushes do not stop the board: below cutting speed it ploughs through them and slows down (see stepBoard)
  if (o.kind === 'bush') desc.setSensor(true);
  if (o.t === 'r') desc.setRestitution(0).setFriction(0.15);
  o._col = S.world.createCollider(desc);
  (S.obsByCol || (S.obsByCol = new Map())).set(o._col.handle, o.t === 'p' ? 'house' : o.t === 'r' ? 'ramp' : o.t === 'b' ? 'box' : o.t === 'o' ? 'wall' : o.t);
  if (o.kind) S.cutMap.set(o._col.handle, o);
}

// upright prism from a polygon [x0,z0,x1,z1,...] as a triangle mesh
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

/** Ground height according to the physics (for tests). */
export function groundAt(x, z) {
  const hit = S.world.castRay(new RAPIER.Ray({ x, y: 500, z }, { x: 0, y: -1, z: 0 }), 1000, true, undefined, G_WORLD << 16 | G_WORLD);
  return hit ? 500 - hit.timeOfImpact : null;
}

/** Removes a cut obstacle from the physics. */
/** Adds an obstacle to a running world (a sown tree that has grown up). */
export function insertObstacle(o) {
  if (!S.grid) return;
  o._gone = false; o._col = null; const bb = (o._bb = obsBox(o));
  for (let gj = Math.floor(bb[2] / CELL); gj <= Math.floor(bb[3] / CELL); gj++) for (let gi = Math.floor(bb[0] / CELL); gi <= Math.floor(bb[1] / CELL); gi++) {
    const k = gi + ',' + gj; let a = S.grid.get(k); if (!a) S.grid.set(k, (a = [])); a.push(o);
  }
  if (boxDist(bb, S.actAt.x, S.actAt.z) <= ACT_R) { addObstacle(o, S.W); if (o._col) S.active.add(o); }
}
export function removeObstacle(o) {
  o._gone = true;
  if (o._col && S.world) { S.cutMap.delete(o._col.handle); S.world.removeCollider(o._col, true); o._col = null; }
  if (S.active) S.active.delete(o);
}

// ---------- the board

/** Places the board, with shape {hw, hl}. gy = ground height. */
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
  activateNear(x, z, true);
  // stand on the ground's slope, not level, so no corner starts buried on a steep hill
  _q.setFromAxisAngle(UP, h);
  let nx = 0, ny = 1, nz = 0;
  { const hit = S.world.castRayAndGetNormal(new RAPIER.Ray({ x, y: gy + 5, z }, { x: 0, y: -1, z: 0 }), 20, true, undefined, undefined, S.col, b);
    if (hit && hit.normal.y > 0.2) { nx = hit.normal.x; ny = hit.normal.y; nz = hit.normal.z; gy = gy + 5 - hit.timeOfImpact; } }
  _q.premultiply(new THREE.Quaternion().setFromUnitVectors(UP, new THREE.Vector3(nx, ny, nz)));
  b.setTranslation({ x: x + nx * HOVER_IDLE, y: gy + ny * HOVER_IDLE + 0.05, z: z + nz * HOVER_IDLE }, true);
  b.setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w }, true);
  b.setLinvel({ x: 0, y: 0, z: 0 }, true); b.setAngvel({ x: 0, y: 0, z: 0 }, true);
  S.wasGrounded = true; S.gy = gy; S.airTime = S.jumpT = 0; S.hov = TUNE.hoverIdle; S.flipOn = false; S.jumpAir = S.spinOk = false;
}

/** Sets the board's horizontal velocity (x, z) but keeps the vertical one. */
export function setPlanarVel(vx, vz) {
  const v = S.body.linvel(); S.body.setLinvel({ x: vx, y: v.y, z: vz }, true);
}

/** Holds the board to a spot on the ground (the rider stands with it in the hand); the height is left to the springs. */
export function holdAt(x, z) {
  const t = S.body.translation(), v = S.body.linvel(); S.body.setTranslation({ x, y: t.y, z }, true); S.body.setLinvel({ x: 0, y: v.y, z: 0 }, true);
}

/**
 * One physics step for the board. Returns the state to mirror into the player's P.
 * ctl: {thr, steer, jump, boost (strength 0..1), top (top speed bonus), bTop, turn}
 */
export function stepBoard(dt, ctl, out) {
  if (!S.col) { out.cuts = []; out.landed = out.impact = 0; out.jumped = false; return; }   // a new world whose board is not placed yet
  const b = S.body, world = S.world;
  const t = b.translation(), rq = b.rotation(), lv = b.linvel(), av = b.angvel();
  activateNear(t.x, t.z);
  _q.set(rq.x, rq.y, rq.z, rq.w);
  _up.set(0, 1, 0).applyQuaternion(_q); _fwd.set(0, 0, 1).applyQuaternion(_q);
  _v.set(lv.x, lv.y, lv.z); _w.set(av.x, av.y, av.z);

  // hover springs
  const kTot = MASS * (2 * Math.PI * TUNE.springHz) ** 2, k = kTot / 4;
  const c = 2 * TUNE.springZeta * Math.sqrt(kTot * MASS) / 4;
  // the board rises from idle height to full hover height as it picks up speed
  // while the rider is on foot the board stays low, ready to step onto
  const hsp = ctl.onFoot ? 0 : Math.min(1, Math.hypot(_v.x, _v.z) / 6), want = TUNE.hoverIdle + (TUNE.hover - TUNE.hoverIdle) * hsp * hsp * (3 - 2 * hsp);
  // The height changes at a steady pace: the springs are stiff, so a sudden step (the rider has just landed and
  // the board is already fast) would throw the board a metre into the air.
  S.hov += Math.max(-1.2 * dt, Math.min(0.35 * dt, want - S.hov)); const hov = S.hov;
  // pressing down: the rider sinks and the board rides lower
  S.press += ((ctl.press && !ctl.onFoot ? 1 : 0) - S.press) * Math.min(1, 10 * dt);
  const rest = Math.max(TUNE.hoverIdle, hov - 0.14 * S.press) + (MASS * GRAVITY) / kTot;
  let hits = 0, gsum = 0; _n.set(0, 0, 0);
  const down = { x: -_up.x, y: -_up.y, z: -_up.z };
  // the front rays look a bit ahead along the velocity, so the springs have time to lift before a ramp
  const ahead = Math.min(0.9, Math.max(0, _v.dot(_fwd)) * 0.035);
  // Hover rays look through vegetation the board can cut at this speed (hedges, bushes, fences for the laser):
  // the board then sinks into it and slices it instead of floating on top of it.
  const spNow = Math.hypot(_v.x, _v.z);
  // (a collider dropped since the last step can still be found by a ray or a pair, and then comes as null: skip it)
  const seeThrough = (c2) => { if (!c2) return false; const o = S.cutMap.get(c2.handle); return !(o && (o.kind === 'hedge' || o.kind === 'bush' || o.kind === 'fence') && ctl.canCut && ctl.canCut(o, spNow / 1.12, true)); };   // only with a clear margin over the cutting speed
  for (const corner of S.corners) {
    _r.copy(corner).applyQuaternion(_q); _p.set(t.x + _r.x, t.y + _r.y, t.z + _r.z);
    const o = corner.z > 0 ? ahead : 0;
    const org = { x: _p.x + _up.x * RAY_UP + _fwd.x * o, y: _p.y + _up.y * RAY_UP + _fwd.y * o, z: _p.z + _up.z * RAY_UP + _fwd.z * o };
    let hit = world.castRayAndGetNormal(new RAPIER.Ray(org, down), RAY_LEN + RAY_UP, false, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, undefined, S.col, b, seeThrough);
    let d = hit ? hit.timeOfImpact - RAY_UP : 0;
    // On a steep slope a corner can end up below the ground, so its ray starts under the surface and misses
    // (or reads a negative distance). Then measure from well above, straight down, and project onto the board's up.
    // a ray that starts inside an obstacle (a hedge the board has sunk into) says nothing useful: skip it
    if (hit && d < 0 && !(S.groundCol && hit.collider && hit.collider.handle === S.groundCol.handle)) continue;
    // only a roughly upright board may measure from above: upside down in a flip it would read as landed metres up
    if ((!hit || d < 0) && _up.y < 0.5) continue;
    if (!hit || d < 0) {
      const top = { x: _p.x, y: _p.y + 3, z: _p.z };
      const h2 = world.castRayAndGetNormal(new RAPIER.Ray(top, { x: 0, y: -1, z: 0 }), 3 + RAY_LEN, false, undefined, undefined, S.col, b, (c2) => !!c2 && (c2 === S.groundCol || c2.handle === (S.groundCol && S.groundCol.handle)));
      if (!h2) continue;
      hit = h2; d = (_p.y - (top.y - h2.timeOfImpact)) * Math.max(0.3, _up.y);
    }
    if (d < rest + 0.25) {
      hits++; _n.x += hit.normal.x; _n.y += hit.normal.y; _n.z += hit.normal.z;
      // velocity at the anchor point along the board's up direction
      _a.copy(_w).cross(_r).add(_v);
      const vu = _a.dot(_up);
      const F = Math.min(k * 0.8, Math.max(0, k * (rest - d) - c * vu));   // capped: a buried corner must not catapult the board
      b.applyImpulseAtPoint({ x: _up.x * F * dt, y: _up.y * F * dt, z: _up.z * F * dt }, v3(_p), true);
    }
    gsum += _p.y - _up.y * d;
  }
  const grounded = hits >= 2;
  if (hits) _n.normalize(); else _n.copy(UP);
  S.normal.copy(_n);
  const gy = hits ? gsum / Math.max(1, hits) : S.gy;
  // ground height in the air too: ray straight down from the center
  let groundY = gy;
  {
    const hit = world.castRay(new RAPIER.Ray({ x: t.x, y: t.y, z: t.z }, { x: 0, y: -1, z: 0 }), 60, true, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, undefined, S.col, b);
    groundY = hit ? t.y - hit.timeOfImpact : S.gy;
  }
  S.gy = groundY;
  // In the air: a short hop over a bump is still riding; a jump, or real height, is trick air where you can
  // spin and flip. The board aims to land flat on the slope it is coming down on, a moment ahead.
  const height = t.y - groundY;
  S.jumpT -= dt;   // just after a jump the springs still reach the ground: that is not a landing
  if (grounded) { S.airTime = 0; if (S.jumpT <= 0) S.jumpAir = S.spinOk = false; S.airUp.copy(_n); } else {
    S.airTime += dt;
    if (height > 2.2) S.jumpAir = true;
    if (Math.abs(ctl.steer) < 0.15) S.spinOk = true;   // without a jump, a spin needs a fresh turn of the stick: a held carve does not spin you
    const la = 0.25, h2 = world.castRayAndGetNormal(new RAPIER.Ray({ x: t.x + _v.x * la, y: t.y + 2, z: t.z + _v.z * la }, { x: 0, y: -1, z: 0 }), 14, true, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, undefined, S.col, b);
    const far = h2 && h2.normal.y > 0.6 ? Math.max(0, Math.min(1, (h2.timeOfImpact - 5) / 9)) : 1;   // high up: level
    _a.copy(UP); if (far < 1) _a.set(h2.normal.x, h2.normal.y, h2.normal.z).lerp(UP, far);
    S.airUp.lerp(_a, Math.min(1, 8 * dt)).normalize();
  }
  const trick = !grounded && S.jumpAir, spin = trick && S.spinOk;

  // directions in the ground plane
  const n = grounded ? _n : UP;
  const f = _fwd.clone().addScaledVector(n, -_fwd.dot(n)).normalize();
  _right.copy(f).cross(n).normalize(); // right relative to the board's direction of travel
  const fs = _v.dot(f), lat = _v.dot(_right), sp = Math.hypot(_v.x, _v.z);

  // throttle, brake, boost
  const base = 24 + ctl.top, boost = ctl.boost || 0;
  let F = 0;
  // The motor: pulls less the closer it gets to top speed (like an electric motor) and gives nothing above it.
  // Without throttle only air drag and a little hover friction act, so the board glides.
  const need = (v) => TUNE.drag * v * v + TUNE.roll * MASS * v;
  const vf = Math.max(0, fs);
  if (vf >= TUNE.rideMin * 0.85 && (ctl.thr > 0 || boost > 0)) {
    const vtop = base + ctl.bTop * boost;
    const a0 = (ctl.thr > 0 ? TUNE.acc * ctl.thr : 0) + ctl.bAcc * boost;
    if (vf < vtop) F = need(vf) + MASS * a0 * (1 - vf / vtop);
    // Above top speed it adds nothing but still holds against part of the air, less and less over the next
    // `keep` m/s, so speed won from slopes, landings and boost lasts instead of vanishing at once.
    else F = need(vf) * Math.max(0, 1 - (vf - vtop) / TUNE.keep);
    // uphill the motor takes 70 % of gravity's braking, so ramps and slopes do not eat all the speed
    if (f.y > 0) F += TUNE.uphillAssist * MASS * GRAVITY * f.y * Math.max(ctl.thr, boost);
  } else if (ctl.thr > 0 && fs < -0.3) {
    // gliding backwards with the throttle on: the motor pushes forward (stops the backward glide, then the run takes over)
    F = TUNE.brake * 0.6 * MASS * ctl.thr + (f.y > 0 ? TUNE.uphillAssist * MASS * GRAVITY * f.y * ctl.thr : 0);   // facing uphill: also hold against the slope
  } else if (ctl.thr < 0) F = fs > 1 ? TUNE.brake * MASS * ctl.thr : (fs > -8 ? 9 * MASS * ctl.thr : 0);
  if (!grounded) F *= 0.15;
  // Pumping: pressing down makes slopes pull harder, and more so uphill (the motor hides part of a climb).
  // Pressing downhill and letting go before the climb gains speed; just holding it does not pay.
  let pump = 0;
  if (ctl.press && grounded && fs > 1) {
    pump = -TUNE.pump * GRAVITY * f.y;
    if (pump > 0) pump *= Math.max(0, Math.min(1, (42 - fs) / 8));   // fades out toward 150 km/h
    else pump *= TUNE.pumpUp;
    F += MASS * pump;
  }
  out.pump = pump;
  let ix = f.x * F * dt, iy = f.y * F * dt, iz = f.z * F * dt;
  if (ctl.runDv && grounded) { ix += f.x * MASS * ctl.runDv; iy += f.y * MASS * ctl.runDv; iz += f.z * MASS * ctl.runDv; }
  // air drag and hover friction
  const vm = _v.length();
  const roll = grounded ? TUNE.roll * MASS : 0;
  ix -= (TUNE.drag * vm + roll) * _v.x * dt; iz -= (TUNE.drag * vm + roll) * _v.z * dt; iy -= TUNE.drag * vm * _v.y * dt;
  // lateral grip allows a little drift
  if (grounded) { const g = -MASS * lat * (1 - Math.exp(-TUNE.grip * dt)); ix += _right.x * g; iy += _right.y * g; iz += _right.z * g; }
  if (ctl.press && !grounded) iy -= MASS * TUNE.dive * dt;   // in the air: dive for the landing
  // small hops: the board holds on to the ground, so a bumpy downhill does not leave you floating without grip
  if (!grounded && !trick && height < 0.9) iy -= MASS * TUNE.hug * dt;
  b.applyImpulse({ x: ix, y: iy, z: iz }, true);

  // jump
  let jumped = false;
  if (ctl.jump && grounded) {
    const v = b.linvel(); b.setLinvel({ x: v.x, y: Math.max(v.y, 0) + TUNE.jumpV * (1 + 0.3 * (ctl.charge || 0)), z: v.z }, true); jumped = true; S.jumpAir = S.spinOk = true; S.jumpT = 0.2;
  }

  // steering: yaw rate around the ground normal
  // On the ground the turn is limited by how much lateral acceleration a carve can take (a = v·ω),
  // so at high speed the turn gets wide. In the air the rider can rotate the board freely (the velocity does not follow).
  const vabs = Math.abs(fs);
  const turn = Math.min(2.6 * ctl.turn * (0.4 + 0.6 * Math.min(1, vabs / 3)), TUNE.aLat * ctl.turn / Math.max(1, vabs)) * (fs < -0.5 ? -1 : 1);
  // A flip turns around one level axis across the way the board pointed when it began, so it stays clean also
  // from a sloping or carving take-off. Released, it goes on until the board is nearly upright.
  const flipping = trick && (!!ctl.flip || (S.flipOn && _up.y <= 0.35));
  if (flipping && !S.flipOn) { S.flipAxis.set(1, 0, 0).applyQuaternion(_q).setY(0).normalize(); }
  S.flipOn = flipping;
  let target = -ctl.steer * (grounded || !spin ? turn : 3.2);
  if (!grounded && !flipping && sp > 3 && (!spin || !ctl.steer) && _up.y > 0.35) {
    // the nose follows the way you are going (tail first after a half spin), gently after a trick
    let e = Math.atan2(_v.x, _v.z) - Math.atan2(_fwd.x, _fwd.z); e = Math.atan2(Math.sin(e), Math.cos(e));
    if (spin && Math.abs(e) > Math.PI / 2) e -= Math.sign(e) * Math.PI;
    target = Math.max(-3, Math.min(3, e * (spin ? 2.5 : 6)));
  }
  const wn = _w.dot(n);
  _w.addScaledVector(n, (target - wn) * Math.min(1, 12 * dt));
  // keep the board upright: rotate toward the ground normal (in the air toward vertical, weaker)
  if (grounded) {
    const err = _a.copy(_up).cross(_n);
    const wPerp = _p.copy(_w).addScaledVector(n, -_w.dot(n));
    _w.addScaledVector(err, 180 * dt).addScaledVector(wPerp, -32 * dt);
  } else {
    // In the air: flip input spins the board around its own side axis (front/back flips).
    // Without input the rider levels the board when it is near upright, otherwise it keeps rotating.
    const side = _a.set(1, 0, 0).applyQuaternion(_q);
    if (flipping) {
      if (ctl.flip) S.flipDir = Math.sign(ctl.flip);
      if (ctl.steer) S.flipAxis.applyAxisAngle(UP, target * dt);   // spin and flip together
      const ws = _w.dot(S.flipAxis), rate = ctl.flip ? ctl.flip * 7.5 : S.flipDir * Math.max(5, Math.abs(ws));
      const err = _p.copy(side).cross(S.flipAxis).multiplyScalar(10);
      if (ctl.steer) err.addScaledVector(UP, target);
      err.addScaledVector(S.flipAxis, ws + (rate - ws) * Math.min(1, 8 * dt));
      _w.lerp(err, Math.min(1, 15 * dt)); _w.addScaledVector(S.flipAxis, err.dot(S.flipAxis) - _w.dot(S.flipAxis));
    } else {
      const err = _p.copy(_up).cross(S.airUp);
      const wPerp = _right.copy(_w).addScaledVector(UP, -_w.y);
      _w.addScaledVector(err, 70 * dt).addScaledVector(wPerp, -14 * dt);
    }
  }
  b.setAngvel(v3(_w), true);

  // step
  const pre = b.linvel(), preW = b.angvel();
  world.timestep = dt;
  world.step();
  let post = b.linvel();
  // Cut what the board actually touches (even with the corner in a turn). If the speed is enough
  // the obstacle is removed and the speed from before the impact is restored; the game then subtracts the loss.
  const cuts = [];
  if (ctl.canCut) {
    const preSp = Math.hypot(pre.x, pre.z);
    world.contactPairsWith(S.col, (c2) => {
      if (!c2) return;
      const o = S.cutMap.get(c2.handle); if (!o || cuts.includes(o)) return;
      let touch = false;
      world.contactPair(S.col, c2, (m) => { for (let i = 0; i < m.numContacts(); i++) if (m.contactDist(i) < 0.05) touch = true; });
      if (touch && ctl.canCut(o, preSp)) cuts.push(o);
    });
    // bushes (sensors): cut them at cutting speed, otherwise plough through and lose speed
    let inBush = false;
    world.intersectionPairsWith(S.col, (c2) => {
      if (!c2) return;
      const o = S.cutMap.get(c2.handle); if (!o || o.kind !== 'bush' || cuts.includes(o)) return;
      if (ctl.canCut(o, preSp)) cuts.push(o); else inBush = true;
    });
    out.inBush = inBush;
    if (cuts.length) {
      for (const o of cuts) removeObstacle(o);
      b.setLinvel(pre, true); b.setAngvel(preW, true); post = pre;
    } else if (inBush) {
      const k = Math.exp(-2.2 * dt), v = b.linvel();
      b.setLinvel({ x: v.x * k, y: v.y, z: v.z * k }, true); post = b.linvel();
    }
  }
  let impact = cuts.length ? 0 : Math.hypot(post.x - pre.x, post.z - pre.z);
  // hitting something soft (hedge, bush) only slows you down; it counts as a third of a hard knock
  if (impact > 0) {
    let hard = false, any = false;
    const hit = [];
    world.contactPairsWith(S.col, (c2) => { if (!c2) return; if (S.groundCol && c2.handle === S.groundCol.handle) return; any = true; const o = S.cutMap.get(c2.handle); hit.push(o ? o.kind : (S.obsByCol && S.obsByCol.get(c2.handle)) || 'other'); if (!o || (o.kind !== 'hedge' && o.kind !== 'bush')) hard = true; });
    out.hitKinds = hit;
    // a ramp turns the board upward rather than stopping it: count only the speed really lost, not the change of direction
    if (hit.length && hit.every((k) => k === 'ramp')) impact = Math.max(0, Math.hypot(pre.x, pre.y, pre.z) - Math.hypot(post.x, post.y, post.z));
    if (any && !hard) impact *= TUNE.softKnock;
  }

  // mirror out
  const p2 = b.translation(), q2 = b.rotation();
  _q.set(q2.x, q2.y, q2.z, q2.w); _fwd.set(0, 0, 1).applyQuaternion(_q);
  out.x = p2.x; out.y = p2.y; out.z = p2.z;
  out.vx = post.x; out.vy = post.y; out.vz = post.z;
  out.h = Math.atan2(_fwd.x, _fwd.z);
  { const w2 = b.angvel(); out.wy = w2.y; const sd = _a.set(1, 0, 0).applyQuaternion(_q); out.wr = w2.x * sd.x + w2.y * sd.y + w2.z * sd.z; }
  out.q.copy(_q);
  out.grounded = grounded; out.gy = S.gy;
  out.landed = grounded && !S.wasGrounded ? -pre.y : 0;
  out.landN = out.landed ? Math.max(0, -(pre.x * S.normal.x + pre.y * S.normal.y + pre.z * S.normal.z)) : 0;   // how hard it met the ground itself
  out.jumped = jumped; out.impact = impact; out.cuts = cuts;
  out.trickAir = trick;
  S.wasGrounded = grounded;

  updateLoose(dt);
}

/** Physics for loose parts when the board is not being ridden (menu, garage). */
export function stepIdle(dt) {
  if (!S.world) return;
  S.world.timestep = dt; S.world.step(); updateLoose(dt);
}

// ---------- felled trees
// While the tree is falling it does not collide with the board (otherwise you ride into your own tree).

/**
 * A tree falls as a real body. g is a THREE.Group with its origin at the foot of the trunk.
 * dir: direction of travel (x, z), sp: speed. onLand is called once when the crown hits the ground.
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

// ---------- cut-off pieces

const debrisGeo = new THREE.BoxGeometry(1, 1, 1);
const MAX_DEBRIS = 90;
/**
 * Loose pieces that fly off when something is cut. Collide with the world but not with the board.
 * parent: THREE group to put them in. v: the board's velocity.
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
        // once the tree is lying down it becomes an obstacle for the board too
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

/** Removes all loose parts (when the world restarts). */
export function clearLoose() {
  for (const d of [...S.debris]) killDebris(d);
  for (const f of S.trees) { if (f.body && S.world) S.world.removeRigidBody(f.body); f.g.parent && f.g.parent.remove(f.g); }
  S.trees = [];
}

// ---------- ragdoll (the rider when bailing)
// Parts are capsules on dynamic bodies, joined with Rapier impulse joints: ball joints for the spine,
// neck, shoulders and hips, hinges with limits for elbows and knees. They collide with the world
// (ground, houses, trees, the board's obstacles) but not with each other or the board.
const G_RAG = 0x0008;
const GROUP_RAG = grp(G_RAG, G_WORLD);
let rag = null;

/**
 * parts: [{key, p:{x,y,z}, q:{x,y,z,w}, len, r, off, mass}] - body frame = bone frame; the capsule runs
 *        along the bone's local y, centred at y = off.
 * joints: [{a, b, anchorA, anchorB, hinge?: {axis:{x,y,z}, min, max}}] (anchors in each body's frame)
 * vel: initial linear velocity, spin: initial angular velocity of the torso.
 */
export function spawnRagdoll(parts, joints, vel, spin) {
  removeRagdoll();
  const world = S.world; if (!world) return;
  const bodies = {};
  for (const pt of parts) {
    const bd = RAPIER.RigidBodyDesc.dynamic().setTranslation(pt.p.x, pt.p.y, pt.p.z).setRotation(pt.q)
      .setLinvel(vel.x, vel.y, vel.z).setLinearDamping(0.05).setAngularDamping(1.2).setCcdEnabled(true).setCanSleep(true);
    if (pt.key === 'pelvis' || pt.key === 'chest') bd.setAngvel(spin);
    const body = world.createRigidBody(bd);
    const half = Math.max(0.01, pt.len / 2 - pt.r);
    world.createCollider(RAPIER.ColliderDesc.capsule(half, pt.r).setTranslation(0, pt.off, 0).setMass(pt.mass)
      .setFriction(0.8).setRestitution(0.15).setCollisionGroups(GROUP_RAG), body);
    bodies[pt.key] = body;
  }
  for (const j of joints) {
    const A = bodies[j.a], B = bodies[j.b]; if (!A || !B) continue;
    let data;
    if (j.hinge) {
      data = RAPIER.JointData.revolute(j.anchorA, j.anchorB, j.hinge.axis);
      data.limitsEnabled = true; data.limits = [j.hinge.min, j.hinge.max];
    } else data = RAPIER.JointData.spherical(j.anchorA, j.anchorB);
    world.createImpulseJoint(data, A, B, true);
  }
  rag = bodies;
}
/** Current pose of each part: {key: {p, q}}, or null. */
export function ragdollPose() {
  if (!rag) return null;
  const out = {};
  for (const k in rag) { const t = rag[k].translation(), r = rag[k].rotation(); out[k] = { p: t, q: r }; }
  return out;
}
/** Largest speed of any part (to end the bail once the rider has come to rest). */
export function ragdollSpeed() {
  if (!rag) return 0; let m = 0;
  for (const k in rag) { const v = rag[k].linvel(); m = Math.max(m, Math.hypot(v.x, v.y, v.z)); }
  return m;
}
export function removeRagdoll() {
  if (!rag || !S.world) { rag = null; return; }
  for (const k in rag) S.world.removeRigidBody(rag[k]);
  rag = null;
}

/** Number of colliders in the physics world (for the performance overlay and the benchmark). */
export function colliderCount() { return S.world ? S.world.colliders.len() : 0; }
