// The rider's look: the CC0 "Universal Base Characters" body by Quaternius (public/models/rider.gltf),
// driven by the game's own rider skeleton (rider.js), which keeps doing all the animation, IK and
// the ragdoll. Retargeting works in two steps:
//  1. once, after loading: each model bone is turned so it points the same way as the matching game
//     bone (the model starts in a T-pose, the game rider does not), then the rotation offset between
//     them is stored;
//  2. every frame: each model bone gets the game bone's world rotation times that offset, and the
//     pelvis follows the game's hips.
// The body is coloured with the game's suit material; the helmet and visor ride on the head bone.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const UP = new THREE.Vector3(0, 1, 0), DOWN = new THREE.Vector3(0, -1, 0), FWD = new THREE.Vector3(0, 0, 1);

export async function loadRiderModel(rider, mats, url = 'models/rider.gltf') {
  const gltf = await new GLTFLoader().loadAsync(url);
  const model = gltf.scene;
  let body = null;
  model.traverse((o) => { if (o.isSkinnedMesh) { body = o; } });
  if (!body) throw new Error('rider model: no skinned mesh');
  body.material = mats.suit; body.castShadow = true; body.receiveShadow = false; body.frustumCulled = false;
  const bone = (n) => model.getObjectByName(n);
  const B = rider.bones, root = rider.root;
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

  return {
    model,
    update() {
      root.updateWorldMatrix(true, true);
      // pelvis position follows the hips
      hips.localToWorld(va.copy(pelvisOff)); pelvis.parent.worldToLocal(va); pelvis.position.copy(va);
      for (const m of map) { m.g.getWorldQuaternion(qa); setWorldQuat(m.b, qa.multiply(m.off)); }
    },
  };
}
