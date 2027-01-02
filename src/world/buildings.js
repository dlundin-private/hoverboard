// Houses that look like houses: walls following the footprint, gable roof with eaves and
// chimney on detached houses, flat roof with a parapet on larger buildings, door facing the street.
// Windows are drawn in the shader (facadeMaterial) from the attributes aBase/aTop/aKind,
// so no image textures are needed.
import * as THREE from 'three';
import { tex } from './textures.js';
import { AO_GLSL } from '../render/surface.js';

const PITCH = Math.tan((32 * Math.PI) / 180);
const OVER = 0.4; // eaves

/**
 * houses: [{p:[x0,z0,...], base, wallH, gable:boolean, wall:hex, roof:hex, door:hex, seed}]
 * opts: {hAt(x,z), roadNear(x,z) -> [x,z] | null, rnd}
 */
export function buildHouses(houses, opts) {
  const pos = [], nor = [], col = [], aB = [], aT = [], aK = [], aS = [];
  const c = new THREE.Color(), n = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
  let base = 0, top = 0, kind = 0, surf = 0;   // surf: 0 wooden panelling, 1 brick, 2 render
  const tri = (a, b, d, cc) => {
    e1.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]); e2.set(d[0] - a[0], d[1] - a[1], d[2] - a[2]); n.crossVectors(e1, e2).normalize();
    for (const v of [a, b, d]) { pos.push(v[0], v[1], v[2]); nor.push(n.x, n.y, n.z); col.push(cc.r, cc.g, cc.b); aB.push(base); aT.push(top); aK.push(kind); aS.push(surf); }
  };
  const quad = (a, b, d, e, cc) => { tri(a, b, d, cc); tri(a, d, e, cc); };
  const rnd = opts.rnd;

  for (const H of houses) {
    let p = H.p; const m = p.length / 2; if (m < 3) continue;
    // counterclockwise seen from above (x east, z south) gives outward normals with our ordering
    let s = 0; for (let i = 0; i < m; i++) { const j = (i + 1) % m; s += p[i * 2] * p[j * 2 + 1] - p[j * 2] * p[i * 2 + 1]; }
    if (s < 0) { const q = []; for (let i = m - 1; i >= 0; i--) q.push(p[i * 2], p[i * 2 + 1]); p = q; }
    base = H.base; const wallTop = H.base + H.wallH; top = wallTop;
    const wallC = new THREE.Color(H.wall), roofC = new THREE.Color(H.roof);
    surf = H.wall === 0x9c4a32 ? 1 : H.gable ? 0 : 2;

    // the house's orientation and bounding rectangle
    let best = 0, ang = 0, gx = 0, gz = 0;
    for (let i = 0; i < m; i++) {
      const j = (i + 1) % m, L = Math.hypot(p[j * 2] - p[i * 2], p[j * 2 + 1] - p[i * 2 + 1]);
      if (L > best) { best = L; ang = Math.atan2(p[j * 2 + 1] - p[i * 2 + 1], p[j * 2] - p[i * 2]); }
      gx += p[i * 2]; gz += p[i * 2 + 1];
    }
    gx /= m; gz /= m;
    const ux = Math.cos(ang), uz = Math.sin(ang), vx = -uz, vz = ux;
    let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
    for (let i = 0; i < m; i++) {
      const dx = p[i * 2] - gx, dz = p[i * 2 + 1] - gz, u = dx * ux + dz * uz, v = dx * vx + dz * vz;
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    }
    const W = (u, v, y) => [gx + ux * u + vx * v, y, gz + uz * u + vz * v];
    let area = 0; for (let i = 0; i < m; i++) { const j = (i + 1) % m; area += p[i * 2] * p[j * 2 + 1] - p[j * 2] * p[i * 2 + 1]; } area = Math.abs(area / 2);
    const fill = area / Math.max(1, (u1 - u0) * (v1 - v0));
    const gable = H.gable && fill > 0.72;

    // walls
    kind = 0;
    for (let i = 0; i < m; i++) {
      const j = (i + 1) % m, ax = p[i * 2], az = p[i * 2 + 1], bx = p[j * 2], bz = p[j * 2 + 1];
      quad([ax, base, az], [ax, wallTop, az], [bx, wallTop, bz], [bx, base, bz], wallC);
    }

    if (gable) {
      // gable roof: ridge along u if the house is longest in u, otherwise along v
      const alongU = (u1 - u0) >= (v1 - v0);
      const half = alongU ? (v1 - v0) / 2 : (u1 - u0) / 2;
      const rh = Math.min(3.8, Math.max(1.2, half * PITCH)), ridge = wallTop + rh, eave = wallTop - OVER * PITCH;
      const vc = (v0 + v1) / 2, uc = (u0 + u1) / 2;
      kind = 1; top = wallTop;
      if (alongU) {
        const a0 = u0 - OVER, a1 = u1 + OVER;
        quad(W(a0, v0 - OVER, eave), W(a0, vc, ridge), W(a1, vc, ridge), W(a1, v0 - OVER, eave), roofC);
        quad(W(a1, v1 + OVER, eave), W(a1, vc, ridge), W(a0, vc, ridge), W(a0, v1 + OVER, eave), roofC);
        kind = 0;
        tri(W(u0, v1, wallTop), W(u0, vc, ridge), W(u0, v0, wallTop), wallC);
        tri(W(u1, v0, wallTop), W(u1, vc, ridge), W(u1, v1, wallTop), wallC);
      } else {
        const a0 = v0 - OVER, a1 = v1 + OVER;
        quad(W(u0 - OVER, a1, eave), W(uc, a1, ridge), W(uc, a0, ridge), W(u0 - OVER, a0, eave), roofC);
        quad(W(u1 + OVER, a0, eave), W(uc, a0, ridge), W(uc, a1, ridge), W(u1 + OVER, a1, eave), roofC);
        kind = 0;
        tri(W(u0, v0, wallTop), W(uc, v0, ridge), W(u1, v0, wallTop), wallC);
        tri(W(u1, v1, wallTop), W(uc, v1, ridge), W(u0, v1, wallTop), wallC);
      }
      // chimney
      if (rnd() < 0.7) {
        kind = 2;
        const cu = alongU ? u0 + (u1 - u0) * (0.25 + rnd() * 0.5) : uc + (rnd() - 0.5) * 1.2;
        const cv = alongU ? vc + (rnd() - 0.5) * 1.2 : v0 + (v1 - v0) * (0.25 + rnd() * 0.5);
        const r = 0.32, yb = wallTop + rh * 0.4, yt = ridge + 0.7, cc = new THREE.Color(0x7b3a2a);
        const P = (du, dv, y) => W(cu + du, cv + dv, y);
        quad(P(-r, -r, yb), P(-r, -r, yt), P(r, -r, yt), P(r, -r, yb), cc);
        quad(P(r, -r, yb), P(r, -r, yt), P(r, r, yt), P(r, r, yb), cc);
        quad(P(r, r, yb), P(r, r, yt), P(-r, r, yt), P(-r, r, yb), cc);
        quad(P(-r, r, yb), P(-r, r, yt), P(-r, -r, yt), P(-r, -r, yb), cc);
        quad(P(-r, -r, yt), P(-r, r, yt), P(r, r, yt), P(r, -r, yt), cc.clone().multiplyScalar(0.6));
      }
    } else {
      // flat roof (the edge is darkened in the shader)
      kind = 1;
      const cont = []; for (let i = 0; i < m; i++) cont.push(new THREE.Vector2(p[i * 2], p[i * 2 + 1]));
      for (const t of THREE.ShapeUtils.triangulateShape(cont, [])) {
        const A = [p[t[0] * 2], wallTop, p[t[0] * 2 + 1]], Bv = [p[t[1] * 2], wallTop, p[t[1] * 2 + 1]], Cv = [p[t[2] * 2], wallTop, p[t[2] * 2 + 1]];
        // make sure the normal points up
        e1.set(Bv[0] - A[0], 0, Bv[2] - A[2]); e2.set(Cv[0] - A[0], 0, Cv[2] - A[2]);
        if (e1.z * e2.x - e1.x * e2.z > 0) tri(A, Bv, Cv, roofC); else tri(A, Cv, Bv, roofC);
      }
    }

    // door on the wall that faces the nearest street
    if (H.door != null && m <= 12) {
      const rn = opts.roadNear && opts.roadNear(gx, gz);
      let bi = -1, bd = 1e9;
      for (let i = 0; i < m; i++) {
        const j = (i + 1) % m, L = Math.hypot(p[j * 2] - p[i * 2], p[j * 2 + 1] - p[i * 2 + 1]); if (L < 2.4) continue;
        const mx = (p[i * 2] + p[j * 2]) / 2, mz = (p[i * 2 + 1] + p[j * 2 + 1]) / 2;
        const d = rn ? Math.hypot(mx - rn[0], mz - rn[1]) : -L;
        if (d < bd) { bd = d; bi = i; }
      }
      if (bi >= 0) {
        const j = (bi + 1) % m, ax = p[bi * 2], az = p[bi * 2 + 1], bx = p[j * 2], bz = p[j * 2 + 1], L = Math.hypot(bx - ax, bz - az);
        const tx = (bx - ax) / L, tz = (bz - az) / L, nx = tz, nz = -tx; // outward (counterclockwise order)
        const mx = (ax + bx) / 2 + nx * 0.05, mz = (az + bz) / 2 + nz * 0.05, gy = opts.hAt ? Math.max(base + 0.3, opts.hAt(mx, mz)) : base + 0.3;
        kind = 2; const dc = new THREE.Color(H.door), w = 0.5;
        quad([mx - tx * w, gy, mz - tz * w], [mx - tx * w, gy + 2.1, mz - tz * w], [mx + tx * w, gy + 2.1, mz + tz * w], [mx + tx * w, gy, mz + tz * w], dc);
        // step
        const sc = new THREE.Color(0x9c958b), so = 0.55;
        quad([mx - tx * 0.75, gy + 0.12, mz - tz * 0.75], [mx - tx * 0.75 + nx * so, gy + 0.12, mz - tz * 0.75 + nz * so], [mx + tx * 0.75 + nx * so, gy + 0.12, mz + tz * 0.75 + nz * so], [mx + tx * 0.75, gy + 0.12, mz + tz * 0.75], sc);
        // house number plaque beside the door
        if (H.num && opts.plates) opts.plates.push({ text: H.num, x: mx + tx * 0.95, y: gy + 1.75, z: mz + tz * 0.95, nx, nz });
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aBase', new THREE.Float32BufferAttribute(aB, 1));
  g.setAttribute('aTop', new THREE.Float32BufferAttribute(aT, 1));
  g.setAttribute('aKind', new THREE.Float32BufferAttribute(aK, 1));
  g.setAttribute('aSurf', new THREE.Float32BufferAttribute(aS, 1));
  g.computeBoundingSphere();
  return g;
}

/** Material for the houses: wall color per vertex, windows per floor, dark edge on flat roofs. */
export function facadeMaterial() {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { tPanel: { value: tex('panel') }, tBrick: { value: tex('brick') }, tRender: { value: tex('render') }, tRoof: { value: tex('rooftile') }, tFlat: { value: tex('roofflat') } });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aBase;attribute float aTop;attribute float aKind;attribute float aSurf;varying float vB;varying float vT;varying float vK;varying float vS;varying vec3 vFW;varying vec3 vFN;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvB=aBase;vT=aTop;vK=aKind;vS=aSurf;vFW=(modelMatrix*vec4(transformed,1.0)).xyz;vFN=normalize(mat3(modelMatrix)*objectNormal);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vB;varying float vT;varying float vK;varying float vS;varying vec3 vFW;varying vec3 vFN;uniform sampler2D tPanel;uniform sampler2D tBrick;uniform sampler2D tRender;uniform sampler2D tRoof;uniform sampler2D tFlat;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor=hkR;').replace('#include <aomap_fragment>', AO_GLSL)
      .replace('#include <color_fragment>', `#include <color_fragment>
float hkAO=1.0,hkR=0.8,hkSp=1.0;
{
  // surface texture: panelling, brick or render on walls, tiles or tar paper on roofs
  {vec3 n=normalize(vFN);vec2 tg=normalize(vec2(-n.z,n.x)+vec2(1e-5));vec2 uw=vec2(dot(vFW.xz,tg),vFW.y);vec4 tx=vec4(0.5,0.0,0.0,1.0);
   if(vK<0.5){if(vS<0.5)tx=texture2D(tPanel,uw*0.5);else if(vS<1.5)tx=texture2D(tBrick,uw*0.5);else tx=texture2D(tRender,uw*0.33);}
   else if(vK<1.5){if(n.y>0.9)tx=texture2D(tFlat,vFW.xz*0.33);else tx=texture2D(tRoof,vec2(dot(vFW.xz,tg),vFW.y*1.2)*0.5);}
   else if(n.y<0.5&&vFW.y>vT)tx=texture2D(tBrick,uw*0.6);
   diffuseColor.rgb*=tx.r*2.0;diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.6,0.58,0.54),tx.g);hkR=tx.b;hkAO=tx.a;
   if(vK<0.5)hkAO*=mix(0.5,1.0,smoothstep(0.0,1.6,vFW.y-vB-0.2))*mix(0.55,1.0,smoothstep(0.0,0.9,vT-vFW.y));}   // darker at the foot of the wall and under the eaves
  if(vK<0.5 && abs(vFN.y)<0.35){
    float h=vFW.y-vB-0.3;
    // flat roofs: darker parapet band at the top
    if(vT>vB+7.5 && vFW.y>vT-0.55) diffuseColor.rgb*=0.72;
    else if(vFW.y<vT-0.35 && h>0.6){
      vec2 t=normalize(vec2(-vFN.z,vFN.x));
      float u=dot(vFW.xz,t);
      float fl=2.9, v=mod(h,fl);
      float cu=(fract(u/2.8)-0.5)*2.8;
      float hw=0.62, y0=0.85, y1=2.15;
      float frame=step(abs(cu),hw+0.08)*step(y0-0.08,v)*step(v,y1+0.08);
      float glass=step(abs(cu),hw)*step(y0,v)*step(v,y1);
      float bar=1.0-step(0.035,abs(cu));
      vec3 sky=mix(vec3(0.10,0.13,0.17),vec3(0.42,0.52,0.62),smoothstep(y0,y1,v)*0.8+0.1*sin(u*1.3));
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.93,0.92,0.88),frame);
      diffuseColor.rgb=mix(diffuseColor.rgb,sky,glass*(1.0-bar*0.85));hkR=mix(hkR,0.06,glass*(1.0-bar));   // glass mirrors the sky
    }
    // plinth
    if(h<0.25) diffuseColor.rgb*=0.6;
  }
}`);
  };
  mat.customProgramCacheKey = () => 'hk-facade-tex';
  return mat;
}
