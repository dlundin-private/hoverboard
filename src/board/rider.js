// The rider: a small skeleton standing sideways (left foot forward, like on a
// snowboard or skateboard). Legs are solved with two-bone IK so the feet stay
// planted while the hips move. Everything lives in board space: +z is forward.
//
// Rider frame: forward +z (toes), left +x. The root is turned -90° so the
// rider's left points along the board's direction and the toes face board-left.
//
// Motion is driven by damped springs (no idle sway), so the rider reacts to the
// board — crouching into landings, leading turns with the shoulders, pumping
// weight forward and back — and stands still and tight when riding straight.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const L1 = 0.45, L2 = 0.45;          // thigh, shin
const FOOT_X = 0.31, DECK_Y = 0.07;  // foot positions on the deck

// critically damped-ish spring towards a target
function spring(st, key, target, w, z, dt) {
  const v = key + 'V', vel = st[v] || 0;
  st[v] = vel + ((target - st[key]) * w * w - 2 * z * w * vel) * dt;
  st[key] += st[v] * dt;
}
const smooth = (u) => u * u * (3 - 2 * u);

export function createRider(mats) {
  const { suit, skin, helm, visor, shoe } = mats;
  const root = new THREE.Group(); root.rotation.y = -Math.PI / 2;
  const box = (w, h, d, m, y, parent, x = 0, z = 0) => {
    const g = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); g.position.set(x, y, z); g.castShadow = true; parent.add(g); return g;
  };
  const grp = (parent, x, y, z) => { const g = new THREE.Group(); g.position.set(x, y, z); parent.add(g); return g; };

  const hips = grp(root, 0, 0.95, 0);
  box(0.36, 0.2, 0.22, suit, 0, hips);
  const spine = grp(hips, 0, 0.08, 0);          // lower back
  box(0.38, 0.24, 0.22, suit, 0.12, spine);
  const chest = grp(spine, 0, 0.24, 0);         // upper back and shoulders
  box(0.44, 0.3, 0.26, suit, 0.13, chest);
  const neck = grp(chest, 0, 0.32, 0);
  const head = grp(neck, 0, 0.12, 0);
  const hm = new THREE.Mesh(new THREE.SphereGeometry(0.19, 14, 10), skin); hm.castShadow = true; head.add(hm);
  const hel = new THREE.Mesh(new THREE.SphereGeometry(0.215, 14, 10, 0, Math.PI * 2, 0, Math.PI / 1.8), helm); hel.position.y = 0.02; hel.castShadow = true; head.add(hel);
  box(0.28, 0.08, 0.06, visor, 0, head, 0, 0.18);
  const arm = (side) => {
    const sh = grp(chest, side * 0.26, 0.24, 0); sh.rotation.order = 'ZXY';
    box(0.11, 0.3, 0.11, suit, -0.15, sh);
    const el = grp(sh, 0, -0.3, 0);
    box(0.1, 0.27, 0.1, suit, -0.135, el);
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), skin); hand.position.y = -0.3; el.add(hand);
    return { sh, el, hand };
  };
  const armL = arm(1), armR = arm(-1);
  const leg = (side) => {
    const th = grp(hips, side * 0.11, -0.06, 0); th.rotation.order = 'ZXY';
    box(0.15, L1, 0.15, suit, -L1 / 2, th);
    const kn = grp(th, 0, -L1, 0);
    box(0.13, L2, 0.13, suit, -L2 / 2, kn);
    const ft = grp(kn, 0, -L2, 0); ft.rotation.order = 'ZXY';
    box(0.12, 0.08, 0.28, shoe, -0.02, ft, 0, 0.05);
    return { th, kn, ft };
  };
  const legL = leg(1), legR = leg(-1);

  const _h = new THREE.Vector3(), _w = new THREE.Vector3(), _m = new THREE.Matrix4();

  // two-bone IK in the leg's plane; the knee points forward (+z, toe side)
  function solveLeg(lg, foot, footYaw = 0) {
    hips.updateMatrix();
    _h.copy(lg.th.position).applyMatrix4(hips.matrix);
    // target in hip space (undo the hips' own rotation)
    _m.copy(hips.matrix).invert();
    const t = foot.clone().applyMatrix4(_m), hp = lg.th.position;
    const dx = t.x - hp.x, dy = t.y - hp.y, dz = t.z - hp.z;
    const roll = Math.atan2(dx, -dy);
    const dl = Math.hypot(dx, dy), d = Math.min(L1 + L2 - 1e-3, Math.hypot(dl, dz));
    const a = Math.acos(Math.min(1, Math.max(-1, (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d))));
    const k = Math.acos(Math.min(1, Math.max(-1, (L1 * L1 + L2 * L2 - d * d) / (2 * L1 * L2))));
    const th1 = Math.atan2(dz, dl) + a, bend = Math.PI - k;
    lg.th.rotation.set(-th1, 0, roll);
    lg.kn.rotation.x = bend;
    lg.ft.rotation.set(th1 - bend - hips.rotation.x, footYaw, -roll);
  }

  const S = { crouch: 0.3, shift: 0, lean: 0, twist: 0, armLag: 0, look: 0, bal: 0 };
  const fL = new THREE.Vector3(), fR = new THREE.Vector3();
  let lastVy = 0;

  /**
   * st: {sp, thr, brake, lean (rad, + = toward the toes), yaw (rad/s), vy, air, landed, kick (phase 0..1 or -1),
 *      hw (board half width), groundY (ground below the board centre, negative), dt}
   * Returns the inner hand's world position and how far the rider reaches.
   */
  function update(st) {
    const dt = Math.min(st.dt, 0.05);
    const toe = Math.max(0, st.lean), heel = Math.max(0, -st.lean);

    // knees absorb vertical jolts: a sudden change in vertical speed compresses the legs
    const jolt = (st.vy - lastVy) / Math.max(dt, 1e-3); lastVy = st.vy;
    let crouch = 0.25 + 0.3 * Math.min(1, st.sp / 30) + toe * 0.25 + heel * 0.35;
    if (st.air) crouch = 0.5;
    if (!st.air && jolt > 8) S.crouchV = (S.crouchV || 0) + Math.min(3, jolt * 0.02);
    if (st.landed > 1) S.crouchV = (S.crouchV || 0) + Math.min(4, st.landed * 0.45);
    const kicking = st.kick >= 0;
    // weight: over the front foot to go faster, over the back foot to brake
    // weight follows physics: lean along the line of the force from the feet (st.pitch = tan of that angle along the board),
    // plus a little anticipation from the controls (front foot to speed up, back foot to brake)
    let shift = Math.max(-1, Math.min(1, (st.pitch || 0) * 1.5 + (st.brake ? -0.25 : st.thr > 0 ? 0.15 * st.thr : 0)));
    let twist = st.yaw * 0.18;                    // shoulders lead the turn
    if (kicking) {
      // push like a skater: back fairly upright, the front knee bends as the foot drives back,
      // hips and shoulders turn part way toward the nose, eyes on the way ahead
      const p = st.kick, dip = Math.sin(Math.min(1, Math.max(0, (p - 0.15) / 0.55)) * Math.PI);
      crouch = 0.32 + 0.28 * dip; shift = 0.4; twist = 0.75;
    }
    // how much of the push pose is showing; blends in and out instead of snapping
    spring(S, 'kw', kicking ? 1 : 0, 9, 1, dt);
    const kw = Math.max(0, Math.min(1, S.kw));
    spring(S, 'crouch', Math.min(0.85, crouch), 16, 0.55, dt);
    spring(S, 'shift', shift, 11, 0.8, dt);
    spring(S, 'lean', st.lean, 12, 0.9, dt);
    spring(S, 'twist', Math.max(-0.6, Math.min(1.1, twist)), 10, 0.75, dt);
    spring(S, 'armLag', (st.yaw || 0) * 0.25 + S.shift * 0.2, 7, 0.45, dt);
    const c = Math.max(0, Math.min(0.85, S.crouch));
    // balancing arms: they spread when the weight or the lean changes fast, then settle
    const bal = Math.min(1, Math.abs(S.shiftV || 0) * 0.35 + Math.abs(S.leanV || 0) * 0.25);
    spring(S, 'bal', bal, 9, 0.7, dt);

    // hips: down when crouching, over the front foot when pumping, toward toes/heels in a carve
    // when kicking, the hips move out over the toe edge so the push foot can reach the ground beside the board
    S.kickZ = (S.kickZ || 0) + ((kicking ? 0.2 : 0) - (S.kickZ || 0)) * Math.min(1, 10 * dt);
    hips.position.set(S.shift * 0.26, 0.97 - c * 0.36, toe * 0.18 - heel * 0.26 + S.kickZ);
    hips.rotation.set(0.05 + c * 0.15, S.shift * 0.12 + S.twist * 0.25, 0);
    // back bends forward with the crouch; chest counter-rotates against the hips
    // while pushing the back stays straighter (a skater does not hunch over the board)
    const bend = 1 - 0.55 * kw;
    spine.rotation.set((0.15 + c * 0.25) * bend + toe * 0.2 - heel * 0.08, S.twist * 0.35, -S.shift * 0.32 * bend);
    chest.rotation.set((0.08 + c * 0.15) * bend + toe * 0.15, S.twist * 0.45, -S.lean * 0.15 - S.shift * 0.18 * bend);
    neck.rotation.set(-0.15 - c * 0.35 * bend, 0.95 - S.twist * 0.8 + kw * 0.3, S.lean * 0.15);  // eyes on the line ahead
    head.rotation.set(0, 0.2, 0);

    // feet: the front foot stays planted; the back foot can push
    fL.set(FOOT_X, DECK_Y, 0.02);
    fR.set(-FOOT_X, DECK_Y, 0.02);
    let yawL = 0, yawR = 0;
    if (kicking) {
      const p = st.kick, GROUND_Y = st.groundY, OUT = st.hw + 0.12;  // plant outside the deck edge
      yawL = 0.9 * kw;                                   // front foot turns toward the nose, like a skater
      if (p < 0.2) {                                     // lift the back foot and bring it forward
        const u = smooth(p / 0.2);
        fR.set(-FOOT_X + u * 0.45, DECK_Y + Math.sin(u * Math.PI) * 0.18 + (GROUND_Y - DECK_Y) * u, 0.02 + u * (OUT - 0.02));
      } else if (p < 0.62) {                             // plant next to the front foot and push far back
        const u = (p - 0.2) / 0.42, e = 1 - Math.pow(1 - u, 2.2);
        fR.set(0.14 - e * 0.8, GROUND_Y, OUT);
      } else {                                           // swing back up onto the deck
        const u = smooth((p - 0.62) / 0.38);
        fR.set(-0.66 + u * (0.66 - FOOT_X), GROUND_Y + (DECK_Y - GROUND_Y) * u + Math.sin(u * Math.PI) * 0.22, OUT - u * (OUT - 0.02));
      }
    }
    if (!kicking) yawL = 0.9 * kw;                       // and pivots back as the push pose fades
    solveLeg(legL, fL, yawL); solveLeg(legR, fR, yawR);

    // arms: out for balance, lagging behind the body; in a deep carve the inner hand reaches for the ground
    const lag = S.armLag;
    armL.sh.rotation.set(-0.25 - toe * 1.5 + heel * 0.25 - lag * 0.4, 0, 0.62 + toe * 0.25 + heel * 0.45 + c * 0.2 - S.shift * 0.35);
    armL.el.rotation.set(-0.45 + toe * 0.35, 0, 0);
    armR.sh.rotation.set(-0.15 + heel * 1.3 - toe * 0.2 + lag * 0.4, 0, -0.62 - heel * 0.35 - toe * 0.35 - c * 0.2 - S.shift * 0.35);
    armR.el.rotation.set(-0.45 + heel * 0.25, 0, 0);
    armL.sh.rotation.z += S.bal * 0.6; armR.sh.rotation.z -= S.bal * 0.6; armL.el.rotation.x -= S.bal * 0.3; armR.el.rotation.x -= S.bal * 0.3;
    if (st.air) { armL.sh.rotation.z += 0.55; armR.sh.rotation.z -= 0.55; armL.el.rotation.x -= 0.3; armR.el.rotation.x -= 0.3; }
    if (kw > 0.001) {
      // relaxed counter-swing: the back arm comes forward a little while the pushing foot goes back
      const p = Math.max(0, st.kick), sw = !kicking ? 0 : p < 0.2 ? -0.3 * smooth(p / 0.2) : p < 0.62 ? -0.3 + 1.6 * ((p - 0.2) / 0.42) : 1.3 * (1 - smooth((p - 0.62) / 0.38));
      const mix = (a, b) => a + (b - a) * kw;
      armR.sh.rotation.x = mix(armR.sh.rotation.x, -0.1 - sw * 0.5); armR.sh.rotation.z = mix(armR.sh.rotation.z, -0.28);
      armL.sh.rotation.x = mix(armL.sh.rotation.x, 0.05 + sw * 0.35); armL.sh.rotation.z = mix(armL.sh.rotation.z, 0.32);
      armR.el.rotation.x = mix(armR.el.rotation.x, -0.5); armL.el.rotation.x = mix(armL.el.rotation.x, -0.45);
    }

    // safety: a bad input must not leave the body in an invalid pose for good
    for (const k in S) if (!Number.isFinite(S[k])) S[k] = 0;
    const hand = toe > heel ? armL.hand : armR.hand;
    root.updateMatrixWorld(true);
    hand.getWorldPosition(_w);
    return { hand: _w, reach: Math.max(toe, heel) };
  }

  const boxMesh = skinify(root);
  return { root, update, boxMesh, bones: { hips, spine, chest, neck, armL, armR, legL, legR }, get shift() { return S.shift; } };
}

// All the body parts (about 30 boxes and spheres) drawn as one skinned mesh: each part is rigidly
// bound to the group it hangs in, which serves as its bone. One draw call per material (five)
// instead of one per part, for the picture and again for the shadow. The groups stay ordinary
// Object3Ds, so the animation, the IK and the ragdoll move them exactly as before.
function skinify(root) {
  root.updateMatrixWorld(true);
  const bones = [], index = new Map(), byMat = new Map(), parts = [];
  root.traverse((o) => { if (o.isMesh) parts.push(o); });
  const toRoot = new THREE.Matrix4().copy(root.matrixWorld).invert(), m4 = new THREE.Matrix4();
  for (const m of parts) {
    const bone = m.parent;
    if (!index.has(bone)) { index.set(bone, bones.length); bones.push(bone); }
    let g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
    g.applyMatrix4(m4.multiplyMatrices(toRoot, m.matrixWorld));
    const n = g.attributes.position.count, si = new Uint16Array(n * 4), sw = new Float32Array(n * 4), b = index.get(bone);
    for (let i = 0; i < n; i++) { si[i * 4] = b; sw[i * 4] = 1; }
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
    if (!byMat.has(m.material)) byMat.set(m.material, []);
    byMat.get(m.material).push(g);
    m.visible = false;   // kept as a transform (the hands are read for the grass brush)
  }
  const mats = [...byMat.keys()];
  const geo = mergeGeometries(mats.map((mt) => mergeGeometries(byMat.get(mt))), true);
  const sm = new THREE.SkinnedMesh(geo, mats);
  sm.castShadow = true; sm.receiveShadow = false; sm.frustumCulled = false;
  root.add(sm); sm.updateMatrixWorld(true);
  sm.bind(new THREE.Skeleton(bones), sm.matrixWorld);
  return sm;
}
