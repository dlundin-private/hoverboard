// Copies the rider model from Quaternius' Universal Base Characters (CC0) into public/models/.
// Only the mesh and skeleton are kept: the image textures are dropped (the game's style has no
// image textures; the rider is coloured with the game's own suit material), as are hair and eyes
// (the rider wears a helmet).
//
// Usage: node scripts/rider-asset.mjs "<path to 'Base Characters/Godot - UE'>"
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';

const src = process.argv[2];
if (!src) { console.error('usage: node scripts/rider-asset.mjs <dir with Superhero_Male_FullBody.gltf>'); process.exit(1); }
const name = 'Superhero_Male_FullBody';
const j = JSON.parse(readFileSync(join(src, name + '.gltf'), 'utf8'));

// plain materials without textures
j.materials = j.materials.map((m) => ({ name: m.name, pbrMetallicRoughness: { baseColorFactor: [0.8, 0.8, 0.8, 1], metallicFactor: 0, roughnessFactor: 0.9 } }));
delete j.images; delete j.textures; delete j.samplers;
// keep only the body mesh in the scene: hair and eyes go (their nodes lose the mesh)
for (const n of j.nodes) if (n.mesh != null && j.meshes[n.mesh].primitives.every((p) => !/Superhero/.test(j.materials[p.material].name))) delete n.mesh;
j.buffers[0].uri = 'rider.bin';
j.asset = { ...j.asset, copyright: 'Universal Base Characters by Quaternius, CC0 1.0 (https://quaternius.com)' };

mkdirSync('public/models', { recursive: true });
writeFileSync('public/models/rider.gltf', JSON.stringify(j));
copyFileSync(join(src, name + '.bin'), 'public/models/rider.bin');
writeFileSync('public/models/LICENSE-rider.txt', 'Rider model: Universal Base Characters by Quaternius (https://quaternius.com).\nLicense: CC0 1.0 Universal, https://creativecommons.org/publicdomain/zero/1.0/\nTextures removed; materials replaced by the game.\n');
console.log('public/models/rider.gltf, rider.bin written');
