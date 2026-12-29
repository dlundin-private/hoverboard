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

  const hips = grp(root, 0, 0.95, 0); hips.rotation.order = 'YXZ';   // turn first, then lean in the body's own frame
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
  const fL = new THREE.Vector3(), fR = new THREE.Vector3(), fS = new THREE.Vector3();
  // a foot on the run: on the ground from ahead to behind, then up and forward again (x = the running direction)
  function stepFoot(phase, amp, z, stand) {
    const p = phase - Math.floor(phase), G = 0.4;
    if (p < G) return fS.set((0.36 - 0.8 * p / G) * amp + stand * (1 - amp), DECK_Y, z);
    const u = (p - G) / (1 - G);
    return fS.set((-0.44 + 0.8 * smooth(u)) * amp + stand * (1 - amp), DECK_Y + Math.sin(u * Math.PI) * 0.34 * amp, z);
  }
  let lastVy = 0;

  /**
   * st: {sp, thr, brake, lean (rad, + = toward the toes), yaw (rad/s), vy, air, landed, dt,
   *      run: {w (1 = on foot beside the board, 0 = riding), phase (0 right foot plants, 0.5 left), legs (0 standing, 1 running),
   *            hold (1 = board in the right hand), tuck (0..1, knees up in the jump onto the board)}}
   * On foot the root stands on the ground (y = 0) and the body faces the nose; riding, y = 0 is the board.
   * Returns the inner hand's world position and how far the rider reaches.
   */
  function update(st) {
    const dt = Math.min(st.dt, 0.05);
    const toe = Math.max(0, st.lean), heel = Math.max(0, -st.lean);

    // knees absorb vertical jolts: a sudden change in vertical speed compresses the legs
    const jolt = (st.vy - lastVy) / Math.max(dt, 1e-3); lastVy = st.vy;
    let crouch = 0.25 + 0.3 * Math.min(1, st.sp / 30) + toe * 0.25 + heel * 0.35;
    if (st.air) crouch = 0.5;
    if (st.press) crouch = Math.max(crouch, 0.82);   // pressing down
    if (!st.air && jolt > 8) S.crouchV = (S.crouchV || 0) + Math.min(3, jolt * 0.02);
    if (st.landed > 1) S.crouchV = (S.crouchV || 0) + Math.min(4, st.landed * 0.45);
    // weight: over the front foot to go faster, over the back foot to brake
    // weight follows physics: lean along the line of the force from the feet (st.pitch = tan of that angle along the board),
    // plus a little anticipation from the controls (front foot to speed up, back foot to brake)
    let shift = Math.max(-1, Math.min(1, (st.pitch || 0) * 1.5 + (st.brake ? -0.25 : st.thr > 0 ? 0.15 * st.thr : 0)));
    let twist = st.yaw * 0.18;                    // shoulders lead the turn
    // how much of the running pose is showing: in the jump the body turns into the sideways stance
    const run = st.run, kw = run ? run.w : 0, legs = run ? run.legs : 0;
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
    // on foot the hips face the nose (a quarter turn)
    const mix = (a, b) => a + (b - a) * kw;
    hips.position.set(mix(S.shift * 0.26, 0), mix(0.97 - c * 0.36, 0.97 - 0.05 * legs), mix(toe * 0.18 - heel * 0.26, 0));
    hips.rotation.set(mix(0.05 + c * 0.15, 0.1 * legs), mix(S.shift * 0.12 + S.twist * 0.25, Math.PI / 2), 0);
    // back bends forward with the crouch; chest counter-rotates against the hips
    // running: a straight back leaning a little into the push, head up and looking straight ahead
    const nk = 1 - kw;
    spine.rotation.set(mix(0.15 + c * 0.25 + toe * 0.2 - heel * 0.08, 0.03 + 0.2 * legs), S.twist * 0.35 * nk, -S.shift * 0.32 * nk);
    chest.rotation.set(mix(0.08 + c * 0.15 + toe * 0.15, 0.02 + 0.04 * legs), S.twist * 0.45 * nk, (-S.lean * 0.15 - S.shift * 0.18) * nk);
    neck.rotation.set(mix(-0.15 - c * 0.35, -0.03 - 0.3 * legs), (0.95 - S.twist * 0.8) * nk, S.lean * 0.15 * nk);  // eyes on the line ahead
    head.rotation.set(0, 0.2 * nk, 0);

    // feet: planted on the deck; on foot they step under the body, and in the jump the knees come up
    fL.set(FOOT_X, DECK_Y, 0.02); fR.set(-FOOT_X, DECK_Y, 0.02);
    if (kw > 0) {
      fR.lerp(stepFoot(run.phase, legs, 0.09, 0.05), kw); fL.lerp(stepFoot(run.phase + 0.5, legs, -0.09, -0.05), kw);
      fR.y += run.tuck * 0.2; fL.y += run.tuck * 0.26;
    }
    solveLeg(legL, fL, 0); solveLeg(legR, fR, 0);

    // arms: out for balance, lagging behind the body; in a deep carve the inner hand reaches for the ground
    const lag = S.armLag;
    armL.sh.rotation.set(-0.25 - toe * 1.5 + heel * 0.25 - lag * 0.4, 0, 0.62 + toe * 0.25 + heel * 0.45 + c * 0.2 - S.shift * 0.35);
    armL.el.rotation.set(-0.45 + toe * 0.35, 0, 0);
    armR.sh.rotation.set(-0.15 + heel * 1.3 - toe * 0.2 + lag * 0.4, 0, -0.62 - heel * 0.35 - toe * 0.35 - c * 0.2 - S.shift * 0.35);
    armR.el.rotation.set(-0.45 + heel * 0.25, 0, 0);
    armL.sh.rotation.z += S.bal * 0.6; armR.sh.rotation.z -= S.bal * 0.6; armL.el.rotation.x -= S.bal * 0.3; armR.el.rotation.x -= S.bal * 0.3;
    if (st.air) { armL.sh.rotation.z += 0.55; armR.sh.rotation.z -= 0.55; armL.el.rotation.x -= 0.3; armR.el.rotation.x -= 0.3; }
    if (kw > 0.001) {
      // on foot: the left arm swings against its leg with a bent elbow, the right one holds the board by its deck
      // pad, straight down, and swings forward to let it go
      const sw = Math.cos(run.phase * Math.PI * 2) * legs, h = run.hold, toss = Math.sin(Math.PI * Math.min(1, 1 - h));
      armL.sh.rotation.x = mix(armL.sh.rotation.x, 0.05 - sw * 0.7); armL.sh.rotation.z = mix(armL.sh.rotation.z, 0.12); armL.el.rotation.x = mix(armL.el.rotation.x, -0.2 - legs);
      armR.sh.rotation.x = mix(armR.sh.rotation.x, (0.05 + sw * 0.12) * h - toss * 0.9 + (1 - h) * sw * 0.5); armR.sh.rotation.z = mix(armR.sh.rotation.z, -0.12 - 0.1 * h); armR.el.rotation.x = mix(armR.el.rotation.x, -0.12 - 0.7 * (1 - h));
      armL.sh.rotation.z += run.tuck * 0.9; armR.sh.rotation.z -= run.tuck * 0.9;   // arms out for balance in the jump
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
