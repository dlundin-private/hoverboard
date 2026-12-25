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
// Kicking off blends in motion capture: the upper body and the push foot's ankle follow the sprint
// clip of Quaternius' Universal Animation Library (CC0, public/models/rider-anim.json, made by
// scripts/anim-asset.mjs). Each bone takes the clip's change from the clip's rest pose, applied to the
// rider's own rest pose (the two bodies are built a little differently). The clip runs in step with the
// push: its right foot's forward-to-back stroke is stretched over the game's planted push, its recovery
// over the game's swing. The push leg's hip and knee follow the clip through the swing (heel up behind,
// knee driving forward) and hand over to the game's IK while the foot is planted, so it really meets the
// ground; the clip leg is kept beside the board and never through the ground. The standing leg stays on IK.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const UP = new THREE.Vector3(0, 1, 0), DOWN = new THREE.Vector3(0, -1, 0), FWD = new THREE.Vector3(0, 0, 1);

// bones that follow the clip while pushing (the legs stay on the IK; the push foot's ankle and toes join in)
const MOCAP_BONES = ['spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head', 'clavicle_l', 'upperarm_l', 'lowerarm_l', 'hand_l',
  'clavicle_r', 'upperarm_r', 'lowerarm_r', 'hand_r', 'foot_r', 'ball_r'];
// The clip frame where its right foot starts a push (furthest forward), matched to the game's plant at phase 0.2.
const PLANT_PHASE = 0.2, PUSH_END = 0.62;
// the push leg: hip and knee from the clip while the foot is in the air
const LEG_BONES = ['thigh_r', 'calf_r'];
const smooth = (x) => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };
// how much of the swing comes from the clip at push phase p (0 while the foot is planted)
const swingWeight = (p, firstStride) => p >= PUSH_END ? smooth((p - PUSH_END) / 0.08) : firstStride ? 0 : 1 - smooth((p - 0.1) / 0.1);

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
  for (const n of [...MOCAP_BONES, ...LEG_BONES]) { const b = bone(n); if (b) restModel.set(n, b.quaternion.clone()); }
  root.add(model);
  root.updateWorldMatrix(true, true);

  // model bone, game bone, direction of the game bone in its own frame (null: rotation only), child bone for the model direction
  const map = [
    ['pelvis', B.hips, null, null],
    ['spine_01', B.spine, UP, 'spine_02'], ['spine_02', B.spine, UP, 'spine_03'], ['spine_03', B.chest, UP, 'neck_01'],
    ['neck_01', B.neck, UP, 'Head'], ['Head', B.neck, null, null],
    ['upperarm_l', B.armL.sh, DOWN, 'lowerarm_l'], ['lowerarm_l', B.armL.el, DOWN, 'hand_l'], ['hand_l', B.armL.el, DOWN, 'middle_01_l'],
    ['upperarm_r', B.armR.sh, DOWN, 'lowerarm_r'], ['lowerarm_r', B.armR.el, DOWN, 'hand_r'], ['hand_r', B.armR.el, DOWN, 'middle_01_r'],
    ['thigh_l', B.legL.th, DOWN, 'calf_l'], ['calf_l', B.legL.kn, DOWN, 'foot_l'], ['foot_l', B.legL.ft, FWD, 'ball_l'],
    ['thigh_r', B.legR.th, DOWN, 'calf_r'], ['calf_r', B.legR.kn, DOWN, 'foot_r'], ['foot_r', B.legR.ft, FWD, 'ball_r'],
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
  const centre = hp.clone().addScaledVector(upDir, 0.065);
  helmet.position.copy(centre); helmet.quaternion.setFromUnitVectors(UP, upDir);
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.06, 0.05), mats.visor);
  visor.position.copy(centre).addScaledVector(fwd, 0.125).addScaledVector(upDir, -0.01);
  visor.quaternion.copy(root.getWorldQuaternion(new THREE.Quaternion()));
  root.add(helmet, visor); root.updateWorldMatrix(true, true);
  head.attach(helmet); head.attach(visor);

  rider.boxMesh.visible = false;   // the box rider stays as the skeleton only

  // motion capture: per bone, the clip's rest inverse and the rider's rest, so a clip frame becomes rest * (clipRest^-1 * frame)
  const clip = anim && anim.clips && anim.clips.sprint;
  const mocap = clip ? MOCAP_BONES.filter((n) => bone(n) && clip.bones[n] && anim.rest[n]).map((n) => ({
    b: bone(n), restM: restModel.get(n), restInv: new THREE.Quaternion().fromArray(anim.rest[n]).invert(), seq: clip.bones[n],
  })) : [];
  const legs = clip ? LEG_BONES.filter((n) => bone(n) && clip.bones[n] && anim.rest[n]).map((n) => ({
    b: bone(n), restM: restModel.get(n), restInv: new THREE.Quaternion().fromArray(anim.rest[n]).invert(), seq: clip.bones[n], ik: new THREE.Quaternion(),
  })) : [];
  const thighR = bone('thigh_r'), ankleR = bone('foot_r'), ballR = bone('ball_r');
  const qf0 = new THREE.Quaternion(), qf1 = new THREE.Quaternion(), qt = new THREE.Quaternion(), qr = new THREE.Quaternion();
  const hipP = new THREE.Vector3(), ikA = new THREE.Vector3(), ax = new THREE.Vector3();
  let lastPhase = PLANT_PHASE, prevPhase = -1, firstStride = true;
  // the clip frame for push phase p: forward-to-back over the planted push, back-to-forward over the swing
  const frameAt = (p) => {
    const n = clip.frames, A = clip.footFwdA, d = ((clip.footFwdB - A) % n + n) % n || n / 2;
    const q = ((p - PLANT_PHASE) % 1 + 1) % 1, P = PUSH_END - PLANT_PHASE;
    const f = q < P ? A + (q / P) * d : A + d + ((q - P) / (1 - P)) * (n - d);
    return ((f % n) + n) % n;
  };
  // a clip frame, as the rider's own local rotation for that bone
  const sample = (m, f0, f1, u) => { qf0.fromArray(m.seq, f0 * 4); qf1.fromArray(m.seq, f1 * 4); qf0.slerp(qf1, u); return qt.copy(m.restM).multiply(qr.copy(m.restInv).multiply(qf0)); };
  const local = (o, v) => root.worldToLocal(o.getWorldPosition(v));
  // the push leg from the clip with weight w, rolled about the body's forward axis so the ankle stays as far out
  // beside the board as the IK put it; returns how far the foot clears the ground (negative: through it)
  const pushLeg = (w, f0, f1, u, groundY) => {
    for (const m of legs) m.b.quaternion.copy(m.ik).slerp(sample(m, f0, f1, u), w);
    thighR.updateWorldMatrix(false, true);
    local(thighR, hipP); const a = local(ankleR, va);
    const roll = Math.atan2(a.z - hipP.z, hipP.y - a.y) - Math.atan2(ikA.z - hipP.z, hipP.y - ikA.y);
    root.getWorldQuaternion(qa); ax.set(1, 0, 0).applyQuaternion(qa);
    thighR.getWorldQuaternion(qb); setWorldQuat(thighR, qa.setFromAxisAngle(ax, roll).multiply(qb));
    return Math.min(local(ankleR, va).y - (groundY + 0.09), ballR ? local(ballR, va).y - (groundY + 0.03) : 1);
  };

  return {
    model,
    /** kick: { kw: how much of the push pose shows (0..1), phase: the push phase 0..1 or -1 } */
    update(kick) {
      root.updateWorldMatrix(true, true);
      // pelvis position follows the hips
      hips.localToWorld(va.copy(pelvisOff)); pelvis.parent.worldToLocal(va); pelvis.position.copy(va);
      for (const m of map) { m.g.getWorldQuaternion(qa); setWorldQuat(m.b, qa.multiply(m.off)); }
      const kw = kick ? kick.kw : 0;
      if (!mocap.length || !(kw > 0.01)) return;
      const kicking = kick.phase >= 0;
      if (kicking) {
        if (prevPhase < 0) firstStride = true; else if (kick.phase < prevPhase) firstStride = false;
        lastPhase = kick.phase;
      }
      prevPhase = kicking ? kick.phase : -1;
      // one push is one full clip cycle (right stride and left stride), in step with the plant
      const fr = frameAt(lastPhase);
      const f0 = Math.floor(fr), f1 = (f0 + 1) % clip.frames, u = fr - f0, w = Math.min(1, kw);
      for (const m of mocap) m.b.quaternion.slerp(sample(m, f0, f1, u), w);
      model.updateMatrixWorld(true);
      // the push leg's swing from the clip; if that would put the foot through the ground, less of it
      let wl = kicking && legs.length === 2 && kick.groundY !== undefined ? w * swingWeight(lastPhase, firstStride) : 0;
      if (wl > 0.01) {
        for (const m of legs) m.ik.copy(m.b.quaternion);
        local(ankleR, ikA);
        for (let i = 0; i < 4 && pushLeg(wl, f0, f1, u, kick.groundY) < 0; i++) wl = i < 2 ? wl * 0.5 : 0;
        thighR.updateWorldMatrix(false, true);
      }
    },
  };
}
