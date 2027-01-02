// Level of detail for the many small things (trees, bushes, hedges, fences).
//
// Each instanced mesh keeps all its instances and stays the source of truth (the game writes
// matrices and colours into it). It is turned into the FAR version: a simpler geometry, no shadow,
// and a vertex shader that hides the instances near the player. A second NEAR mesh with the full
// geometry and shadows gets a copy of only the instances within LOD_R of the player; it is refreshed
// when the player has moved a few metres or when the source changed (something was cut).
//
// The near radius covers the sun's shadow box (±60 m around a point 25 m ahead of the player),
// so everything that can throw a visible shadow is in the near set.
import * as THREE from 'three';

export const LOD_R = 85;
let lodR = LOD_R;
/** Near radius (m); phones use a smaller one. */
export function setLodRadius(r) { lodR = r; LOD_U.uLodR.value = r; _last.x = 1e9; }
export const LOD_U = { uLodC: { value: new THREE.Vector3(0, -1e6, 0) }, uLodR: { value: LOD_R } };

function farMaterial(src) {
  const m = src.clone();
  const prev = src.onBeforeCompile, prevKey = src.customProgramCacheKey ? src.customProgramCacheKey.bind(src) : () => '';
  m.onBeforeCompile = (sh, r) => {
    if (prev) prev.call(src, sh, r);
    sh.uniforms.uLodC = LOD_U.uLodC; sh.uniforms.uLodR = LOD_U.uLodR;
    sh.vertexShader = 'uniform vec3 uLodC;\nuniform float uLodR;\n' + sh.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
#ifdef USE_INSTANCING
  { vec4 lodP = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    if (distance(lodP.xz, uLodC.xz) < uLodR) gl_Position = vec4(2.0, 2.0, 2.0, 1.0); }
#endif`);
  };
  m.customProgramCacheKey = () => prevKey() + '|lodfar';
  return m;
}

/** Splits src (an InstancedMesh already in the scene) into near (full detail, shadows) and far (farGeo). */
export function lodPair(src, farGeo) {
  const near = new THREE.InstancedMesh(src.geometry, src.material, Math.max(1, src.count));
  near.count = 0; near.visible = false; near.frustumCulled = false; near.castShadow = true; near.receiveShadow = true;
  src.parent.add(near);
  if (farGeo) src.geometry = farGeo;
  src.material = farMaterial(src.material);
  src.castShadow = false; src.receiveShadow = true;
  return { src, near, ver: -1, cver: -1 };
}

const _last = { x: 1e9, z: 1e9 };
/** Refreshes the near sets when the centre moved more than 6 m or a source changed. Returns true if it did. */
export function lodUpdate(pairs, cx, cz, force) {
  if (!pairs || !pairs.length) return false;
  let changed = force || Math.hypot(cx - _last.x, cz - _last.z) > 6;
  if (!changed) for (const p of pairs) if (p.src.instanceMatrix.version !== p.ver) { changed = true; break; }
  if (!changed) return false;
  _last.x = cx; _last.z = cz;
  const R2 = lodR * lodR;
  for (const p of pairs) {
    const s = p.src, a = s.instanceMatrix.array, n = s.count, na = p.near.instanceMatrix.array;
    const sc = s.instanceColor;
    if (sc && !p.near.instanceColor) p.near.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(p.near.instanceMatrix.count * 3), 3);
    const nc = p.near.instanceColor ? p.near.instanceColor.array : null;
    let k = 0;
    for (let i = 0; i < n; i++) {
      const dx = a[i * 16 + 12] - cx, dz = a[i * 16 + 14] - cz;
      if (dx * dx + dz * dz >= R2) continue;
      for (let j = 0; j < 16; j++) na[k * 16 + j] = a[i * 16 + j];
      if (sc && nc) { nc[k * 3] = sc.array[i * 3]; nc[k * 3 + 1] = sc.array[i * 3 + 1]; nc[k * 3 + 2] = sc.array[i * 3 + 2]; }
      k++;
    }
    p.near.count = k; p.near.visible = k > 0; p.near.instanceMatrix.needsUpdate = true; if (nc) p.near.instanceColor.needsUpdate = true;
    p.ver = s.instanceMatrix.version;
  }
  LOD_U.uLodC.value.set(cx, 0, cz);
  return true;
}
/** Forget the last centre (a new world was built). */
export function lodReset() { _last.x = 1e9; _last.z = 1e9; LOD_U.uLodC.value.set(0, -1e6, 0); }
