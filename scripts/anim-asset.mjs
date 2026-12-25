// Extracts the rider's motion-capture clips from Quaternius' Universal Animation Library (CC0)
// into a small JSON file (public/models/rider-anim.json): local bone rotations sampled at 30 fps
// for the bones the game blends in while kicking off, plus each bone's rest rotation so the
// motion can be transferred as a change from rest onto the rider's own (differently built) body.
//
// Usage: node scripts/anim-asset.mjs "<path to UAL1_Standard.glb>"
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const src = process.argv[2];
if (!src) { console.error('usage: node scripts/anim-asset.mjs <UAL1_Standard.glb>'); process.exit(1); }
const buf = readFileSync(src);
const jsonLen = buf.readUInt32LE(12);
const j = JSON.parse(buf.subarray(20, 20 + jsonLen).toString());
const binStart = 20 + jsonLen + 8;
const bin = buf.subarray(binStart);

const CLIPS = { sprint: 'Sprint_Loop', jog: 'Jog_Fwd_Loop' };
const BONES = ['pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head', 'clavicle_l', 'upperarm_l', 'lowerarm_l', 'hand_l',
  'clavicle_r', 'upperarm_r', 'lowerarm_r', 'hand_r', 'thigh_r', 'calf_r', 'foot_r', 'ball_r'];
const FPS = 30;

const nodeIndex = new Map(j.nodes.map((n, i) => [n.name, i]));
function accessor(i) {
  const a = j.accessors[i], v = j.bufferViews[a.bufferView];
  const n = { SCALAR: 1, VEC3: 3, VEC4: 4 }[a.type];
  if (a.componentType !== 5126) throw new Error('expected float data');
  const off = (v.byteOffset || 0) + (a.byteOffset || 0), stride = v.byteStride || n * 4;
  const out = [];
  for (let k = 0; k < a.count; k++) { const row = []; for (let c = 0; c < n; c++) row.push(bin.readFloatLE(off + k * stride + c * 4)); out.push(n === 1 ? row[0] : row); }
  return out;
}
const nlerp = (a, b, t) => {
  const d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3], s = d < 0 ? -1 : 1;
  const q = a.map((x, i) => x + (s * b[i] - x) * t), l = Math.hypot(...q);
  return q.map((x) => x / l);
};
const r5 = (x) => Math.round(x * 1e5) / 1e5;

const out = { source: 'Universal Animation Library by Quaternius, CC0 1.0 (https://quaternius.com)', fps: FPS, rest: {}, clips: {} };
for (const b of BONES) out.rest[b] = (j.nodes[nodeIndex.get(b)].rotation || [0, 0, 0, 1]).map(r5);
for (const [key, name] of Object.entries(CLIPS)) {
  const anim = j.animations.find((a) => a.name === name);
  if (!anim) throw new Error('missing clip ' + name);
  const tracks = {};
  let dur = 0;
  for (const ch of anim.channels) {
    if (ch.target.path !== 'rotation') continue;
    const bone = j.nodes[ch.target.node].name; if (!BONES.includes(bone)) continue;
    const s = anim.samplers[ch.sampler], times = accessor(s.input), vals = accessor(s.output);
    tracks[bone] = { times, vals }; dur = Math.max(dur, times[times.length - 1]);
  }
  const frames = Math.round(dur * FPS), bones = {};
  for (const b of BONES) {
    const tr = tracks[b], seq = [];
    for (let f = 0; f < frames; f++) {
      const t = f / FPS;
      if (!tr) { seq.push(...out.rest[b]); continue; }
      let k = tr.times.findIndex((x) => x > t); if (k <= 0) k = k < 0 ? tr.times.length - 1 : 1;
      const t0 = tr.times[k - 1], t1 = tr.times[k], u = t1 > t0 ? Math.min(1, Math.max(0, (t - t0) / (t1 - t0))) : 0;
      seq.push(...nlerp(tr.vals[k - 1], tr.vals[k], u).map(r5));
    }
    bones[b] = seq;
  }
  // The frame where the right foot is furthest forward of the pelvis: the start of its push.
  // Forward kinematics along pelvis > thigh_r > calf_r > foot_r with the rig's own bone offsets.
  const qmul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
  const qrot = (q, v) => { const p = qmul(qmul(q, [v[0], v[1], v[2], 0]), [-q[0], -q[1], -q[2], q[3]]); return [p[0], p[1], p[2]]; };
  const tr = (n) => j.nodes[nodeIndex.get(n)].translation || [0, 0, 0];
  let best = -1e9, bestF = 0, minF = 0, worst = 1e9;
  const pelvisChain = ['thigh_r', 'calf_r', 'foot_r'];
  for (let f = 0; f < frames; f++) {
    const at = (b) => bones[b].slice(f * 4, f * 4 + 4);
    let q = at('pelvis'), p = [0, 0, 0];
    for (const b of pelvisChain) { const o = qrot(q, tr(b)); p = [p[0] + o[0], p[1] + o[1], p[2] + o[2]]; q = qmul(q, at(b)); }
    // the pelvis' forward in the rig: the character faces +z in its own (Y-up after the root's turn) frame,
    // which is -y in pelvis-parent space for this Z-up rig; compare both and keep the sign that varies most
    const fwd = p[1];
    if (fwd > best) { best = fwd; bestF = f; }
    if (fwd < worst) { worst = fwd; minF = f; }
  }
  out.clips[key] = { dur: r5(frames / FPS), frames, footFwdA: bestF, footFwdB: minF, bones };
  console.log(name, frames, 'frames; right foot extremes at frames', bestF, minF);
}
mkdirSync('public/models', { recursive: true });
writeFileSync('public/models/rider-anim.json', JSON.stringify(out));
writeFileSync('public/models/LICENSE-rider-anim.txt', 'Rider kick-off motion: Universal Animation Library by Quaternius (https://quaternius.com).\nLicense: CC0 1.0 Universal, https://creativecommons.org/publicdomain/zero/1.0/\nExtracted by scripts/anim-asset.mjs (sprint and jog clips, selected bones).\n');
console.log('wrote public/models/rider-anim.json');
