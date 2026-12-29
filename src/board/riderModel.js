// The rider's look: the CC0 "Universal Base Characters" body by Quaternius (public/models/rider.gltf),
// driven by the game's own rider skeleton (rider.js), which keeps doing all the animation, IK and
// the ragdoll. Retargeting works in two steps:
//  1. once, after loading: each model bone is turned so it points the same way as the matching game
//     bone (the model starts in a T-pose, the game rider does not), then the rotation offset between
//     them is stored;
//  2. every frame: each model bone gets the game bone's world rotation times that offset, and the
//     pelvis follows the game's hips.
// The body is coloured with the game's suit material; the helmet and visor ride on the head bone.
//
// On foot (running with the board in the hand, see mount.js) the body follows motion capture: the sprint clip
// of Quaternius' Universal Animation Library (CC0, public/models/rider-anim.json, made by
// scripts/anim-asset.mjs). Each bone takes the clip's change from the clip's rest pose, applied to the
// rider's own rest pose (the two bodies are built a little differently). The file holds the right leg; the left
// leg is its mirror image half a cycle later. The arm that holds the board stays with the game's pose, and the
// body is set down so the lowest foot meets the ground.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const CURL_AXIS = new THREE.Vector3(1, 0, 0), CURL_ANGLE = 1.15;   // finger bones: bend per joint when gripping
const UP = new THREE.Vector3(0, 1, 0), DOWN = new THREE.Vector3(0, -1, 0), FOOT = new THREE.Vector3(0, -0.36, 0.93).normalize();   // from ankle to ball of the foot when the sole is flat

// bones that follow the clip on foot; ARM_BONES only when the hand is empty
const ARM_BONES = ['clavicle_r', 'upperarm_r', 'lowerarm_r', 'hand_r'];
const LEG_BONES = ['thigh', 'calf', 'foot', 'ball'];
const MOCAP_BONES = ['spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head', 'clavicle_l', 'upperarm_l', 'lowerarm_l', 'hand_l', ...ARM_BONES,
  ...LEG_BONES.map((n) => n + '_r'), ...LEG_BONES.map((n) => n + '_l')];

export async function loadRiderModel(rider, mats, url = 'models/rider.gltf', animUrl = 'models/rider-anim.json') {
  const [gltf, anim] = await Promise.all([
    new GLTFLoader().loadAsync(url),
    fetch(animUrl).then((r) => (r.ok ? r.json() : null)).catch(() => null),
  ]);
  const model = gltf.scene;
  let body = null;
  model.traverse((o) => { if (o.isSkinnedMesh) { body = o; } });
  if (!body) throw new Error('rider model: no skinned mesh');
  body.material = mats.suit; body.castShadow = true; body.receiveShadow = false; body.frustumCulled = false;
  const bone = (n) => model.getObjectByName(n);
  const B = rider.bones, root = rider.root;
  // the rider's own rest rotations, before the retargeting below turns the bones
  const restModel = new Map();
  for (const n of MOCAP_BONES) { const b = bone(n); if (b) restModel.set(n, b.quaternion.clone()); }
  root.add(model);
  root.updateWorldMatrix(true, true);

  // model bone, game bone, direction of the game bone in its own frame (null: rotation only), child bone for the model direction
  const map = [
    ['pelvis', B.hips, null, null],
    ['spine_01', B.spine, UP, 'spine_02'], ['spine_02', B.spine, UP, 'spine_03'], ['spine_03', B.chest, UP, 'neck_01'],
    ['neck_01', B.neck, UP, 'Head'], ['Head', B.neck, null, null],
    ['upperarm_l', B.armL.sh, DOWN, 'lowerarm_l'], ['lowerarm_l', B.armL.el, DOWN, 'hand_l'], ['hand_l', B.armL.el, DOWN, 'middle_01_l'],
    ['upperarm_r', B.armR.sh, DOWN, 'lowerarm_r'], ['lowerarm_r', B.armR.el, DOWN, 'hand_r'], ['hand_r', B.armR.el, DOWN, 'middle_01_r'],
    ['thigh_l', B.legL.th, DOWN, 'calf_l'], ['calf_l', B.legL.kn, DOWN, 'foot_l'], ['foot_l', B.legL.ft, FOOT, 'ball_l'],
    ['thigh_r', B.legR.th, DOWN, 'calf_r'], ['calf_r', B.legR.kn, DOWN, 'foot_r'], ['foot_r', B.legR.ft, FOOT, 'ball_r'],
  ].map(([n, g, dir, child]) => ({ b: bone(n), g, dir, child: child && bone(child) })).filter((m) => m.b && m.g);

  const qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), qp = new THREE.Quaternion(), va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3();
  const setWorldQuat = (b, qWorld) => { b.parent.getWorldQuaternion(qp); b.quaternion.copy(qp.invert().multiply(qWorld)); b.updateWorldMatrix(false, true); };

  // 1. point every model bone like its game bone, then remember the offsets
  for (const m of map) {
    if (!m.dir) continue;
    m.b.getWorldPosition(va); m.child.getWorldPosition(vb);
    const cur = vb.sub(va).normalize();
    m.g.getWorldQuaternion(qa); const want = vc.copy(m.dir).applyQuaternion(qa).normalize();
    const turn = new THREE.Quaternion().setFromUnitVectors(cur, want);
    m.b.getWorldQuaternion(qb); setWorldQuat(m.b, turn.multiply(qb));
  }
  for (const m of map) { m.g.getWorldQuaternion(qa); m.b.getWorldQuaternion(qb); m.off = qa.clone().invert().multiply(qb); }
  // the pelvis keeps its position relative to the hips, in the hips' frame
  const pelvis = map[0].b, hips = B.hips;
  const pelvisOff = hips.worldToLocal(pelvis.getWorldPosition(new THREE.Vector3()));

  // helmet and visor on the head bone, placed from the head's position and the body's forward
  const head = bone('Head'), neck = bone('neck_01');
  const hp = head.getWorldPosition(new THREE.Vector3()), np = neck.getWorldPosition(new THREE.Vector3());
  const upDir = hp.clone().sub(np).normalize();
  const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(root.getWorldQuaternion(new THREE.Quaternion())).normalize();
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.145, 16, 12, 0, Math.PI * 2, 0, Math.PI / 1.75), mats.helm);
  helmet.castShadow = true;
  const centre = hp.clone().addScaledVector(upDir, 0.085);
  helmet.position.copy(centre); helmet.quaternion.setFromUnitVectors(UP, upDir);
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.06, 0.05), mats.visor);
  visor.position.copy(centre).addScaledVector(fwd, 0.125).addScaledVector(upDir, -0.01);
  visor.quaternion.copy(root.getWorldQuaternion(new THREE.Quaternion()));
  // (worked out in world space, so turn it into the root's: the rider may already stand somewhere in the world)
  const rootInv = root.getWorldQuaternion(new THREE.Quaternion()).invert();
  for (const o of [helmet, visor]) { root.worldToLocal(o.position); o.quaternion.premultiply(rootInv); }
  root.add(helmet, visor); root.updateWorldMatrix(true, true);
  head.attach(helmet); head.attach(visor);

  rider.boxMesh.visible = false;   // the box rider stays as the skeleton only

  // motion capture: per bone, the clip's rest inverse and the rider's rest, so a clip frame becomes rest * (clipRest^-1 * frame)
  const clip = anim && anim.clips && anim.clips.sprint;
  const mocap = clip ? MOCAP_BONES.map((n) => {
    const mirror = !clip.bones[n], src = mirror ? n.replace(/_l$/, '_r') : n;
    return bone(n) && clip.bones[src] && anim.rest[src] ? { b: bone(n), restM: restModel.get(n), restInv: new THREE.Quaternion().fromArray(anim.rest[src]).invert(), seq: clip.bones[src], mirror, arm: ARM_BONES.includes(n) } : null;
  }).filter(Boolean) : [];
  const soles = [['foot_l', 0.09], ['foot_r', 0.09], ['ball_l', 0.03], ['ball_r', 0.03]].map(([n, h]) => ({ b: bone(n), h })).filter((s) => s.b);
  const qf0 = new THREE.Quaternion(), qf1 = new THREE.Quaternion(), qt = new THREE.Quaternion(), qr = new THREE.Quaternion();
  // the clip at phase p (0 = the right foot is furthest forward), as the rider's own local rotation for that bone
  const sample = (m, p) => {
    const n = clip.frames, f = (((clip.footFwdA + (p + (m.mirror ? 0.5 : 0)) * n) % n) + n) % n, f0 = Math.floor(f) % n;
    qf0.fromArray(m.seq, f0 * 4); qf1.fromArray(m.seq, ((f0 + 1) % n) * 4); qf0.slerp(qf1, f - Math.floor(f));
    qr.copy(m.restInv).multiply(qf0); if (m.mirror) qr.set(qr.x, -qr.y, -qr.z, qr.w);
    return qt.copy(m.restM).multiply(qr);
  };

  // the right hand closes around the board's handle
  const fingers = []; for (const f of ['index', 'middle', 'ring', 'pinky']) for (const k of ['01', '02', '03']) { const b = bone(f + '_' + k + '_r'); if (b) fingers.push({ b, rest: b.quaternion.clone() }); }
  const handR = bone('hand_r'), knuckle = bone('middle_01_r'), CURL = new THREE.Quaternion();
  let curled = 0;

  return {
    model,
    /** Where a carried handle lies: just past the knuckles, in the closed hand (world space). */
    palm(out) { handR.getWorldPosition(va); return knuckle.getWorldPosition(out).lerp(va, -0.25); },
    /** run: see rider.js (w, phase, legs, hold) */
    update(run) {
      const grip = run ? run.w * run.hold : 0;
      if (grip !== curled) { curled = grip; for (const f of fingers) f.b.quaternion.copy(f.rest).multiply(CURL.setFromAxisAngle(CURL_AXIS, CURL_ANGLE * grip)); }
      root.updateWorldMatrix(true, true);
      // pelvis position follows the hips
      hips.localToWorld(va.copy(pelvisOff)); pelvis.parent.worldToLocal(va); pelvis.position.copy(va);
      for (const m of map) { m.g.getWorldQuaternion(qa); setWorldQuat(m.b, qa.multiply(m.off)); }
      const on = run ? run.w : 0, w = mocap.length ? on * run.legs : 0;
      if (!(on > 0.01)) return;
      if (w > 0.01) for (const m of mocap) { const k = m.arm ? w * (1 - run.hold) : w; if (k > 0.01) m.b.quaternion.slerp(sample(m, run.phase), k); }
      model.updateMatrixWorld(true);
      // set the body down on its lowest foot: all the way when standing, only a little when running, where both feet
      // are in the air in the long part of the stride
      let low = Infinity; for (const s of soles) low = Math.min(low, root.worldToLocal(s.b.getWorldPosition(va)).y - s.h);
      const off = (low < 0 ? -low : -Math.min(0.07 + 0.25 * (1 - run.legs), Math.max(0, low))) * on * (1 - (run.tuck || 0));
      pelvis.getWorldPosition(va); root.worldToLocal(va); va.y += off; root.localToWorld(va); pelvis.parent.worldToLocal(va); pelvis.position.copy(va);
      model.updateMatrixWorld(true);
    },
  };
}
