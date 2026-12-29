// A dense, continuous grass field in the spirit of lawn-mowing games.
//
// The world's grass lives in a mask texture (one RGBA texel per CELL metres):
//   R  grass height (0 = no grass, 255 = MAX_H metres)
//   G  direction the cell was cut in (0..255 = 0..2π), drives the lawn stripes
//   B  burnt by the laser (0 / 255)
//   A  what is sown there (species index + 1, see src/eco), 0 = nothing
// Blades are not stored anywhere. Two instanced layers of blades are generated in
// the vertex shader on a grid that follows the camera (a dense near layer and a
// sparser mid layer); each blade reads its height from the mask. Mowing only
// writes into the mask, so cut strips are crisp and persistent.
import * as THREE from 'three';

export const CELL = 0.5;
export const MAX_H = 1.6;
const TAU = Math.PI * 2;

// One blade: three tapering segments, x = across (-0.5..0.5), y = along (0..1).
function bladeGeometry(segs) {
  const pos = [];
  const w = (t) => 1 - t * 0.85;
  for (let s = 0; s < segs; s++) {
    const t0 = s / segs, t1 = (s + 1) / segs;
    if (s === segs - 1) { pos.push(-w(t0) / 2, t0, 0, w(t0) / 2, t0, 0, 0, 1, 0); continue; }
    pos.push(-w(t0) / 2, t0, 0, w(t0) / 2, t0, 0, w(t1) / 2, t1, 0);
    pos.push(-w(t0) / 2, t0, 0, w(t1) / 2, t1, 0, -w(t1) / 2, t1, 0);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 2 ? 1 : 0)), 3));
  return g;
}

const COMMON_GLSL = /* glsl */ `
uniform sampler2D uMask; uniform vec4 uMaskB;      // minX, minZ, 1/width_m, 1/depth_m
uniform sampler2D uTer; uniform vec4 uTerB; uniform vec2 uTerN; uniform float uHasTer;
uniform vec3 uCam; uniform float uTime; uniform float uN; uniform float uSp;
uniform float uR0; uniform float uR1; uniform float uWidth; uniform vec3 uSun; uniform float uDry;
uniform vec4 uBoard; uniform vec3 uBoardS;   // the board: x,z and direction; half width, half length, height of its underside
uniform vec4 uWake; uniform float uWakeA; uniform vec4 uGust;   // wake: board x,z and direction, strength; gust: x,z, radius, strength
varying vec3 vGCol; varying float vGT;
float gh(vec2 p){ vec3 q=fract(vec3(p.xyx)*0.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
float vnoise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(gh(i),gh(i+vec2(1,0)),f.x),mix(gh(i+vec2(0,1)),gh(i+vec2(1,1)),f.x),f.y); }
float terH(vec2 p){ if(uHasTer<0.5) return 0.0;
  vec2 f=clamp((p-uTerB.xy)/uTerB.z,vec2(0.0),uTerN-1.001); ivec2 i=ivec2(floor(f)); vec2 a=fract(f);
  float h00=texelFetch(uTer,i,0).r,h10=texelFetch(uTer,i+ivec2(1,0),0).r,h01=texelFetch(uTer,i+ivec2(0,1),0).r,h11=texelFetch(uTer,i+ivec2(1,1),0).r;
  return mix(mix(h00,h10,a.x),mix(h01,h11,a.x),a.y); }
`;

/**
 * Patches a Lambert material so each instance becomes a grass blade.
 */
function bladeMaterial(uniforms, kind) {
  const near = kind === 'n';
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n' + COMMON_GLSL)
      .replace('#include <beginnormal_vertex>', `
        // blade placement on a camera-following grid
        float fi=float(gl_InstanceID); float ix=mod(fi,uN), iz=floor(fi/uN);
        vec2 cell0=floor(uCam.xz/uSp)-floor(uN*0.5);
        vec2 cid=cell0+vec2(ix,iz);
        vec2 bp=(cid+vec2(gh(cid),gh(cid+17.3)))*uSp;
        float dist=length(bp-uCam.xz);
        vec2 muv=(bp-uMaskB.xy)*uMaskB.zw;
        vec4 m=texture2D(uMask,muv);
        float inside=step(0.0,muv.x)*step(muv.x,1.0)*step(0.0,muv.y)*step(muv.y,1.0);
        // variation: clumps (about 4 m), tufts (about 1 m) and the odd low patch, so the field is not uniform
        float clump=vnoise(bp*0.26), tuft=vnoise(bp*0.95+3.7), patchy=vnoise(bp*0.06+11.0);
        float hv=mix(0.55,1.1,smoothstep(0.15,0.85,clump))*(0.85+0.3*tuft)*mix(0.45,1.0,smoothstep(0.18,0.4,patchy));
        float seed=step(0.94,gh(cid+21.7));                      // a few tall stalks with seed heads
        float h=m.r*${MAX_H.toFixed(2)}*inside*(0.6+0.5*gh(cid+3.1))*hv*(1.0+seed*0.3);
        h=min(h,m.r*${MAX_H.toFixed(2)}*1.25);                    // tallest stalks about 2 m, never a wall at eye height
        // fade the layer in/out at its radii so the two layers blend
        float fade=smoothstep(uR0-4.0,uR0,dist)*(1.0-smoothstep(uR1-6.0,uR1,dist));
        ${near ? 'fade=1.0-smoothstep(uR1-6.0,uR1,dist);' : ''}
        ${kind === 'f' ? 'fade=smoothstep(uR0-4.0,uR0,dist)*(1.0-smoothstep(uR1-30.0,uR1,dist));' : ''}
        h*=fade;
        // blades under the board are pressed down and never stick up through it
        { vec2 q=bp-uBoard.xy; float al=dot(q,uBoard.zw), ac=q.x*uBoard.w-q.y*uBoard.z, e=max(abs(ac)-uBoardS.x,abs(al)-uBoardS.y);
          h=mix(min(h,uBoardS.z),h,smoothstep(0.0,0.45,e)); }
        float cutLawn=step(m.r,0.09);              // short, freshly mown lawn
        float yaw=gh(cid+7.7)*6.2831;
        float clumpLean=vnoise(bp*0.2+5.0)*6.2831;   // tufts lean together
        vec2 across=vec2(cos(yaw),sin(yaw));
        // lean: random direction, plus mown blades lie down along the cut direction
        float cutDir=m.g*6.2831;
        vec2 lean=mix(vec2(cos(yaw*1.7),sin(yaw*1.7)),vec2(cos(clumpLean),sin(clumpLean)),0.6)*(0.15+0.5*gh(cid+9.1)*tuft);
        lean=mix(lean,vec2(sin(cutDir),cos(cutDir))*0.9,cutLawn);
        float t=position.y;
        float wind=(vnoise(bp*0.08+uTime*vec2(0.35,0.2))-0.5)*1.6*(1.0-cutLawn);
        vec2 sway=vec2(wind,wind*0.6)*0.35+lean;
        // the board's wake: a bow wave that opens like a V behind it and settles again
        { vec2 wr=bp-uWake.xy, side=vec2(uWake.w,-uWake.z); float back=-dot(wr,uWake.zw), wc=dot(wr,side), bk=max(back,0.0);
          float q=(abs(wc)-0.7-bk*0.2)/(0.6+bk*0.05);
          sway+=(side*sign(wc)-uWake.zw*0.35)*exp(-q*q-bk*0.11)*smoothstep(-1.5,0.5,back)*uWakeA*(1.0-cutLawn);
          // a ring that runs out through the grass from a soft landing
          vec2 gr2=bp-uGust.xy; float gl=length(gr2)+0.01, gq=(gl-uGust.z)/1.6; sway+=gr2/gl*exp(-gq*gq)*uGust.w*(1.0-cutLawn); }
        vec3 objectNormal=normalize(vec3(across.y*0.3,1.0,-across.x*0.3));
        vGT=t;
      `)
      .replace('#include <begin_vertex>', `
        float w=uWidth*(0.5+1.1*gh(cid+5.5))*(1.0+cutLawn*0.3)*(1.0-seed*0.5);
        vec3 transformed=vec3(bp.x,terH(bp),bp.y);
        transformed.xz+=across*position.x*w;
        transformed.xz+=sway*h*t*t;
        transformed.y+=h*t*(1.0-0.25*length(sway)*t);
        if(h<0.01) transformed=vec3(0.0,-1000.0,0.0);
        // colour: dark roots, light tips, large patches of hue, mown stripes, burnt by the laser
        float patchN=vnoise(bp*0.035)*0.7+vnoise(bp*0.15)*0.3;
        vec3 root=mix(vec3(0.05,0.12,0.02),vec3(0.08,0.14,0.02),patchN);
        // tips: blue-green, fresh yellow-green and olive fields, darker in dense clumps
        float hueN=vnoise(bp*0.05+7.0);
        vec3 tipA=vec3(0.18,0.44,0.14), tipB=vec3(0.40,0.54,0.10), tipC=vec3(0.36,0.42,0.12);
        vec3 tip=mix(mix(tipA,tipB,smoothstep(0.2,0.6,hueN)),tipC,smoothstep(0.6,0.9,hueN));
        tip*=0.85+0.3*gh(cid+31.0)-0.12*clump;
        // dry tips here and there, seed heads golden
        tip=mix(tip,vec3(0.62,0.58,0.30),smoothstep(0.72,0.95,vnoise(bp*0.12+2.0))*0.6);
        vec3 col=mix(root,tip,smoothstep(0.0,1.0,t));
        col=mix(col,vec3(0.70,0.60,0.32),seed*smoothstep(0.8,1.0,t));
        // dry climates: straw-coloured grass
        col=mix(col,mix(vec3(0.22,0.18,0.07),vec3(0.72,0.6,0.3),t)*(0.8+0.4*patchN),uDry);
        vec2 vd=normalize(bp-uCam.xz+1e-4);
        float stripe=dot(vd,vec2(sin(cutDir),cos(cutDir)));
        vec3 lawn=mix(vec3(0.17,0.34,0.06),vec3(0.30,0.50,0.11),0.5+0.5*stripe);
        col=mix(col,lawn*mix(0.85,1.0,t),cutLawn);
        col=mix(col,mix(vec3(0.08,0.06,0.04),vec3(0.35,0.22,0.08),t),m.b);
        // sunlight through the blades when looking toward the sun
        vec3 vdir=normalize(transformed-uCam);
        float back=pow(max(0.0,dot(vdir,uSun)),3.0)*t*0.5*(1.0-cutLawn);
        vGCol=col+vec3(0.45,0.5,0.08)*back;
      `);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGCol; varying float vGT;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb*=vGCol*(gl_FrontFacing?1.35:1.0);')
      // the back of a blade gets the same upward light as its front (a flipped normal would make it black), only a little darker
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal=normalize(vNormal);');
  };
  mat.customProgramCacheKey = () => 'hk-blades-' + kind;
  return mat;
}

/** x where a polygon [x,z,x,z...] crosses the horizontal line at z, sorted (even-odd rule, same as pip). */
export function polySpans(p, z, out = []) {
  out.length = 0;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    const zi = p[i + 1], zj = p[j + 1];
    if ((zi > z) !== (zj > z)) out.push(p[i] + ((p[j] - p[i]) * (z - zi)) / (zj - zi));
  }
  return out.sort((a, b) => a - b);
}

export class GrassField {
  /**
   * b: {minX, maxX, minZ, maxZ}; ter: terrain {x0,z0,s,nx,nz,heights} or null; seed: random seed.
   */
  constructor(b, ter, rnd) {
    this.x0 = b.minX - 4; this.z0 = b.minZ - 4;
    this.w = Math.ceil((b.maxX - b.minX + 8) / CELL); this.h = Math.ceil((b.maxZ - b.minZ + 8) / CELL);
    this.data = new Uint8Array(this.w * this.h * 4);
    this.rnd = rnd;
    this.tex = new THREE.DataTexture(this.data, this.w, this.h, THREE.RGBAFormat, THREE.UnsignedByteType);
    this.tex.magFilter = THREE.LinearFilter; this.tex.minFilter = THREE.LinearFilter;
    this.tex.needsUpdate = true;
    this.cells = 0; this.cutCells = 0;
    this.dirty = null;
    const terTex = ter ? new THREE.DataTexture(Float32Array.from(ter.heights), ter.nx, ter.nz, THREE.RedFormat, THREE.FloatType) : new THREE.DataTexture(new Float32Array(1), 1, 1, THREE.RedFormat, THREE.FloatType);
    terTex.needsUpdate = true;
    this.terTex = terTex;
    this.uniforms = {
      uMask: { value: this.tex }, uMaskB: { value: new THREE.Vector4(this.x0, this.z0, 1 / (this.w * CELL), 1 / (this.h * CELL)) },
      uTer: { value: terTex }, uTerB: { value: new THREE.Vector4(ter ? ter.x0 : 0, ter ? ter.z0 : 0, ter ? ter.s : 1, 0) },
      uTerN: { value: new THREE.Vector2(ter ? ter.nx : 1, ter ? ter.nz : 1) }, uHasTer: { value: ter ? 1 : 0 },
      uCam: { value: new THREE.Vector3() }, uTime: { value: 0 }, uSun: { value: new THREE.Vector3(0, 1, 0) }, uDry: { value: 0 },
      uWake: { value: new THREE.Vector4(0, 0, 0, 1) }, uWakeA: { value: 0 }, uBoard: { value: new THREE.Vector4(0, 0, 0, 1) }, uBoardS: { value: new THREE.Vector3(0, 0, 9) }, uGust: { value: new THREE.Vector4(0, 0, 0, 0) },
    };
    this.gustT = 9; this.gustA = 0; this.lastT = 0;
    this.meshes = [];
  }

  idx(x, z) { const i = Math.floor((x - this.x0) / CELL), j = Math.floor((z - this.z0) / CELL); return i < 0 || j < 0 || i >= this.w || j >= this.h ? -1 : j * this.w + i; }

  /** Grows grass in a region: {x0,x1,z0,z1, poly?, h0, h1}; pip(poly,x,z) tests polygons. */
  grow(r, pip) {
    const i0 = Math.max(0, Math.floor((r.x0 - this.x0) / CELL)), i1 = Math.min(this.w - 1, Math.floor((r.x1 - this.x0) / CELL));
    const j0 = Math.max(0, Math.floor((r.z0 - this.z0) / CELL)), j1 = Math.min(this.h - 1, Math.floor((r.z1 - this.z0) / CELL));
    void pip;
    const set = (i, j) => {
      const k = (j * this.w + i) * 4;
      if (!this.data[k]) this.cells++;
      this.data[k] = Math.max(this.data[k], Math.round(((r.h0 + (r.h1 - r.h0) * this.rnd()) / MAX_H) * 255));
    };
    if (!r.poly) { for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) set(i, j); return; }
    // polygon: fill row by row between the edge crossings (much faster than testing every cell)
    const xs = [];
    for (let j = j0; j <= j1; j++) {
      polySpans(r.poly, this.z0 + (j + 0.5) * CELL, xs);
      for (let q = 0; q + 1 < xs.length; q += 2) {
        const a = Math.max(i0, Math.ceil((xs[q] - this.x0) / CELL - 0.5)), b = Math.min(i1, Math.floor((xs[q + 1] - this.x0) / CELL - 0.5));
        for (let i = a; i <= b; i++) set(i, j);
      }
    }
  }

  /** Removes grass where an obstacle stands: test(x0,x1,z0,z1) returns true if the cell is blocked. */
  clear(x0, x1, z0, z1, blocked) {
    const i0 = Math.max(0, Math.floor((x0 - this.x0) / CELL)), i1 = Math.min(this.w - 1, Math.floor((x1 - this.x0) / CELL));
    const j0 = Math.max(0, Math.floor((z0 - this.z0) / CELL)), j1 = Math.min(this.h - 1, Math.floor((z1 - this.z0) / CELL));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const k = (j * this.w + i) * 4; if (!this.data[k]) continue;
      const x = this.x0 + (i + 0.5) * CELL, z = this.z0 + (j + 0.5) * CELL;
      if (blocked(x, z)) { this.data[k] = 0; this.cells--; }
    }
  }

  /** Keeps a copy so the field can be restored when the world restarts. */
  snapshot() { this.orig = this.data.slice(); this.origCells = this.cells; }
  reset() { if (this.orig) { this.data.set(this.orig); this.cells = this.origCells; this.cutCells = 0; this.tex.clearUpdateRanges(); this.tex.needsUpdate = true; this.dirty = null; } }

  heightAt(x, z) { const k = this.idx(x, z); return k < 0 ? 0 : (this.data[k * 4] / 255) * MAX_H; }

  /**
   * Cuts everything taller than cutH inside a rotated rectangle (centre x,z, forward fx,fz,
   * half width hw, half length hl). Only cells taller than minH are touched.
   * Returns {cut, touched, pts} where pts lists up to maxPts cut positions (for clippings).
   */
  cut(x, z, fx, fz, hw, hl, minH, cutH, active, burn, maxPts = 12) {
    const R = Math.hypot(hw, hl) + CELL;
    const i0 = Math.max(0, Math.floor((x - R - this.x0) / CELL)), i1 = Math.min(this.w - 1, Math.floor((x + R - this.x0) / CELL));
    const j0 = Math.max(0, Math.floor((z - R - this.z0) / CELL)), j1 = Math.min(this.h - 1, Math.floor((z + R - this.z0) / CELL));
    const minB = (minH / MAX_H) * 255, cutB = Math.max(1, Math.round((cutH / MAX_H) * 255));
    const dirB = Math.round(((Math.atan2(fx, fz) + TAU) % TAU) / TAU * 255);
    let cut = 0, touched = 0; const pts = [];
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const k = (j * this.w + i) * 4; if (this.data[k] <= minB) continue;
      const cx = this.x0 + (i + 0.5) * CELL - x, cz = this.z0 + (j + 0.5) * CELL - z;
      const al = cx * fx + cz * fz, ac = cx * fz - cz * fx;
      if (Math.abs(al) > hl || Math.abs(ac) > hw) continue;
      touched++;
      if (!active) continue;
      if (this.data[k] > cutB + 6) { cut++; this.cutCells++; if (pts.length < maxPts) pts.push(cx + x, cz + z, ac >= 0 ? 1 : -1, this.data[k] / 255 * MAX_H); }
      this.data[k] = cutB; this.data[k + 1] = dirB; this.data[k + 2] = burn ? 255 : 0;
      this.mark(i, j);
    }
    return { cut, touched, pts };
  }

  /** Lowers grass to height y around (x,z) radius r (the rider's hand). Returns cells touched. */
  press(x, z, r, y) {
    const yb = Math.max(1, Math.round((y / MAX_H) * 255)); let n = 0;
    const i0 = Math.max(0, Math.floor((x - r - this.x0) / CELL)), i1 = Math.min(this.w - 1, Math.floor((x + r - this.x0) / CELL));
    const j0 = Math.max(0, Math.floor((z - r - this.z0) / CELL)), j1 = Math.min(this.h - 1, Math.floor((z + r - this.z0) / CELL));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const k = (j * this.w + i) * 4; if (this.data[k] <= yb) continue;
      const dx = this.x0 + (i + 0.5) * CELL - x, dz = this.z0 + (j + 0.5) * CELL - z; if (dx * dx + dz * dz > r * r) continue;
      this.data[k] = yb; this.mark(i, j); n++;
    }
    return n;
  }

  mark(i, j) {
    const d = this.dirty;
    if (!d) this.dirty = { i0: i, i1: i, j0: j, j1: j };
    else { if (i < d.i0) d.i0 = i; if (i > d.i1) d.i1 = i; if (j < d.j0) d.j0 = j; if (j > d.j1) d.j1 = j; }
  }

  /** Uploads the changed rows of the mask. */
  flush() {
    const d = this.dirty; if (!d) return;
    for (let j = d.j0; j <= d.j1; j++) this.tex.addUpdateRange((j * this.w + d.i0) * 4, (d.i1 - d.i0 + 1) * 4);
    this.tex.needsUpdate = true; this.dirty = null;
  }

  /** Creates the two blade layers. quality 0..2 sets density. */
  build(parent, quality = 2) {
    const q = [
      { nN: 220, spN: 0.19, rN: 20, nM: 210, spM: 0.55, rM: 58, nF: 170, spF: 1.3, rF: 110 },
      { nN: 290, spN: 0.155, rN: 22, nM: 270, spM: 0.46, rM: 62, nF: 220, spF: 1.15, rF: 125 },
      { nN: 340, spN: 0.13, rN: 22, nM: 320, spM: 0.4, rM: 64, nF: 270, spF: 1.05, rF: 140 },
    ][quality];
    for (const m of this.meshes) { m.parent && m.parent.remove(m); m.geometry.dispose(); m.material.dispose(); }
    this.meshes = [];
    const mk = (kind, n, sp, r0, r1, segs, width) => {
      const g = bladeGeometry(segs); g.instanceCount = n * n;
      const u = Object.assign({}, this.uniforms, { uN: { value: n }, uSp: { value: sp }, uR0: { value: r0 }, uR1: { value: r1 }, uWidth: { value: width } });
      const mesh = new THREE.Mesh(g, bladeMaterial(u, kind));
      mesh.frustumCulled = false; mesh.receiveShadow = true; parent.add(mesh); this.meshes.push(mesh);
    };
    mk('n', q.nN, q.spN, 0, q.rN, 4, 0.045);
    mk('m', q.nM, q.spM, q.rN, q.rM, 2, 0.11);
    mk('f', q.nF, q.spF, q.rM, q.rF, 1, 0.26);   // far: one triangle per blade, sparse, to about 140 m
    this.quality = quality;
  }

  /** The board this frame: position, direction (unit), half width and length, height of its underside over the ground. */
  under(x, z, dx, dz, hw, hl, y) { this.uniforms.uBoard.value.set(x, z, dx, dz); this.uniforms.uBoardS.value.set(hw, hl, y); }
  /** The board's wake this frame: position, travel direction (unit) and strength 0..1. */
  wake(x, z, dx, dz, a) { this.uniforms.uWake.value.set(x, z, dx, dz); this.uniforms.uWakeA.value = a; }
  /** Starts a ring of bending grass at (x,z). */
  gust(x, z, a) { this.uniforms.uGust.value.set(x, z, 0, a); this.gustT = 0; this.gustA = a; }

  update(cam, time, sunDir) {
    this.gustT += Math.min(0.1, Math.max(0, time - this.lastT)); this.lastT = time;
    const g = this.uniforms.uGust.value; g.z = 1 + this.gustT * 13; g.w = this.gustA * Math.max(0, 1 - this.gustT / 1.6);
    this.uniforms.uCam.value.copy(cam); this.uniforms.uTime.value = time; this.uniforms.uSun.value.copy(sunDir);
    this.flush();
  }

  dispose() {
    for (const m of this.meshes) { m.parent && m.parent.remove(m); m.geometry.dispose(); m.material.dispose(); }
    this.tex.dispose(); this.terTex.dispose();
  }
}
