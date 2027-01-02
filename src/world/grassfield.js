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
// The grid is divided into tiles of TILE x TILE blades; each frame only tiles inside the view are drawn, nearest first.
import * as THREE from 'three';
import { NOISE_U } from '../render/noise.js';

export const CELL = 0.5;
export const MAX_H = 1.6;
const TAU = Math.PI * 2;
const TILE = 10;
const EDGE = 23, RAMP = 24;   // mask value that separates mown from grass; how much it rises per cell outside a soft edge
const _fr = new THREE.Frustum(), _pm = new THREE.Matrix4(), _box = new THREE.Box3();

// One blade: three tapering segments, x = across (-0.5..0.5), y = along (0..1).
function bladeGeometry(segs) {
  // indexed: the blade shader is heavy, so no corner is computed twice (9 vertices instead of 21 for a near blade)
  const pos = [], idx = [];
  const w = (t) => 1 - t * 0.85;
  for (let s = 0; s < segs; s++) {
    const t = s / segs, a = s * 2;
    pos.push(-w(t) / 2, t, 0, w(t) / 2, t, 0);
    if (s === segs - 1) idx.push(a, a + 1, a + 2); else idx.push(a, a + 1, a + 3, a, a + 3, a + 2);
  }
  pos.push(0, 1, 0);
  const g = new THREE.InstancedBufferGeometry(); g.setIndex(idx);
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 2 ? 1 : 0)), 3));
  return g;
}

const COMMON_GLSL = /* glsl */ `
uniform sampler2D uMask; uniform vec4 uMaskB;      // minX, minZ, 1/width_m, 1/depth_m
uniform sampler2D uTer; uniform vec4 uTerB; uniform vec2 uTerN; uniform float uHasTer;
attribute vec2 aTile;                                // first cell of the tile this blade is in
uniform vec3 uCam; uniform float uTall; uniform float uTime; uniform float uN; uniform float uSp;
uniform float uR0; uniform float uR1; uniform float uWidth; uniform vec3 uSun; uniform float uDry;
uniform vec4 uBoard; uniform vec3 uBoardS;   // the board: x,z and direction; half width, half length, height of its underside
uniform vec4 uWake; uniform float uWakeA; uniform vec4 uGust;   // wake: board x,z and direction, strength; gust: x,z, radius, strength
varying vec3 vGCol; varying float vGT;
uniform sampler2D uNA; uniform sampler2D uNB;            // noise maps, see render/noise.js
float gh(vec2 p){ vec3 q=fract(vec3(p.xyx)*0.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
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
        int inTile=gl_InstanceID%${TILE * TILE}; float ix=aTile.x+float(inTile%${TILE}), iz=aTile.y+float(inTile/${TILE});
        vec2 cell0=floor(uCam.xz/uSp)-floor(uN*0.5);
        vec2 cid=cell0+vec2(ix,iz);
        vec2 bp=(cid+vec2(gh(cid),gh(cid+17.3)))*uSp;
        float dist=length(bp-uCam.xz);
        vec2 muv=(bp-uMaskB.xy)*uMaskB.zw;
        vec4 m=texture2D(uMask,muv);
        // soft edges (see softEdges): beside a cut the mask rises slowly, but the grass there stands at full height
        if(uTall>0.0) m.r=max(m.r,mix(m.r,uTall,smoothstep(0.09,0.13,m.r)*(1.0-smoothstep(0.24,0.34,m.r))));
        float inside=step(0.0,muv.x)*step(muv.x,1.0)*step(0.0,muv.y)*step(muv.y,1.0);
        // variation: clumps (about 4 m), tufts (about 1 m), low patches and whole slopes that grow taller or shorter
        vec4 nA=textureLod(uNA,bp/64.0,0.0), nB=textureLod(uNB,bp/512.0,0.0);
        float clump=nA.r, tuft=nA.g, patchy=nB.r, swell=nB.a;
        float hv=mix(0.55,1.1,smoothstep(0.15,0.85,clump))*(0.85+0.3*tuft)*mix(0.45,1.0,smoothstep(0.18,0.4,patchy))*mix(0.72,1.2,smoothstep(0.2,0.8,swell));
        float seed=step(0.94,gh(cid+21.7));                      // a few tall stalks with seed heads
        float h=m.r*${MAX_H.toFixed(2)}*inside*(0.6+0.5*gh(cid+3.1))*hv*(1.0+seed*0.3);
        h=min(h,m.r*${MAX_H.toFixed(2)}*1.25);                    // tallest stalks about 2 m, never a wall at eye height
        // The layers change place by number, not by height: blade by blade one layer thins out over a long stretch while
        // the next is already filling in, always at full height. (Shrinking all blades at once left a ring-shaped dip
        // that followed the camera like a wave.) The blades that remain are wider, so the field stays as dense to the eye.
        float gone=${near ? 'smoothstep(uR1*0.3,uR1,dist)' : 'smoothstep(uR1*0.6,uR1,dist)'};
        float come=${near ? '1.0' : 'smoothstep(uR0*0.45,uR0*0.85,dist)'};
        float pick=gh(cid+41.9);
        h*=smoothstep(0.0,0.1,(1.0-gone)*1.1-pick)*smoothstep(0.0,0.1,come*1.1-fract(pick+0.5));
        float broad=${near ? '1.0+1.1*gone' : 'mix(0.55,1.0,come)*(1.0+0.6*gone)'};
        // blades under the board are pressed down and never stick up through it
        { vec2 q=bp-uBoard.xy; float al=dot(q,uBoard.zw), ac=q.x*uBoard.w-q.y*uBoard.z, e=max(abs(ac)-uBoardS.x,abs(al)-uBoardS.y);
          h=mix(min(h,uBoardS.z),h,smoothstep(0.0,0.45,e)); }
        float cutLawn=step(m.r,0.09);              // short, freshly mown lawn
        float yaw=gh(cid+7.7)*6.2831;
        float clumpLean=nA.b*9.42;   // tufts lean together
        vec2 across=vec2(cos(yaw),sin(yaw));
        // lean: random direction, plus mown blades lie down along the cut direction
        float cutDir=m.g*6.2831;
        vec2 lean=mix(vec2(cos(yaw*1.7),sin(yaw*1.7)),vec2(cos(clumpLean),sin(clumpLean)),0.6)*(0.15+0.5*gh(cid+9.1)*tuft);
        lean=mix(lean,vec2(sin(cutDir),cos(cutDir))*0.9,cutLawn);
        float t=position.y;
        float wind=(textureLod(uNB,bp/400.0+uTime*vec2(0.0110,0.0063),0.0).r-0.5)*1.9*(1.0-cutLawn);   // gusts roll over the field
        vec2 sway=vec2(wind,wind*0.6)*0.35+lean;
        // the board's wake: a bow wave that opens like a V behind it and settles again
        { vec2 wr=bp-uWake.xy, side=vec2(uWake.w,-uWake.z); float back=-dot(wr,uWake.zw), wc=dot(wr,side), bk=max(back,0.0);
          float q=(abs(wc)-0.7-bk*0.2)/(0.6+bk*0.05);
          sway+=(side*sign(wc)-uWake.zw*0.35)*exp(-q*q-bk*0.11)*smoothstep(-1.5,0.5,back)*uWakeA*(1.0-cutLawn);
          // a ring that runs out through the grass from a soft landing
          vec2 gr2=bp-uGust.xy; float gl=length(gr2)+0.01, gq=(gl-uGust.z)/1.6; sway+=gr2/gl*exp(-gq*gq)*uGust.w*(1.0-cutLawn); }
        float nl=0.3*(1.0-cutLawn); vec3 objectNormal=normalize(vec3(across.y*nl,1.0,-across.x*nl));
        vGT=t;
      `)
      .replace('#include <begin_vertex>', `
        float w=uWidth*broad*(0.5+1.1*gh(cid+5.5))*(1.0+cutLawn*0.3)*(1.0-seed*0.5);
        vec3 transformed=vec3(bp.x,terH(bp),bp.y);
        transformed.xz+=across*position.x*w;
        transformed.xz+=sway*h*t*t;
        transformed.y+=h*t*(1.0-0.25*length(sway)*t);
        if(h<0.01) transformed=vec3(0.0,-1000.0,0.0);
        // colour: dark roots, light tips, large patches of hue, mown stripes, burnt by the laser
        float patchN=nB.b;
        vec3 root=mix(vec3(0.05,0.12,0.02),vec3(0.08,0.14,0.02),patchN);
        // tips: blue-green, fresh yellow-green and olive fields, darker in dense clumps
        float hueN=nB.g;
        vec3 tipA=vec3(0.22,0.46,0.13), tipB=vec3(0.40,0.54,0.10), tipC=vec3(0.36,0.42,0.12);
        vec3 tip=mix(mix(tipA,tipB,smoothstep(0.1,0.65,hueN)),tipC,smoothstep(0.6,0.9,hueN));
        tip*=0.85+0.3*gh(cid+31.0)-0.12*clump;
        // dry tips here and there, seed heads golden
        tip=mix(tip,vec3(0.62,0.58,0.30),smoothstep(0.72,0.95,nA.a)*0.6);
        vec3 col=mix(root,tip,smoothstep(0.0,1.0,t));
        col=mix(col,vec3(0.70,0.60,0.32),seed*smoothstep(0.8,1.0,t));
        // dry climates: straw-coloured grass
        col=mix(col,mix(vec3(0.22,0.18,0.07),vec3(0.72,0.6,0.3),t)*(0.8+0.4*patchN),uDry);
        vec2 vd=normalize(bp-uCam.xz+1e-4);
        float stripe=dot(vd,vec2(sin(cutDir),cos(cutDir)));
        vec3 lawn=mix(vec3(0.17,0.34,0.06),vec3(0.30,0.50,0.11),0.5+0.5*stripe);
        col=mix(col,lawn*mix(0.95,1.08,t),cutLawn);
        col=mix(col,mix(vec3(0.08,0.06,0.04),vec3(0.35,0.22,0.08),t),m.b);
        // sunlight through the blades when looking toward the sun
        vec3 vdir=normalize(transformed-uCam);
        float back=pow(max(0.0,dot(vdir,uSun)),3.0)*t*(1.0-cutLawn);
        vGCol=col*(1.0+vec3(0.9,0.95,0.1)*back)+vec3(0.34,0.38,0.05)*back;
        // gloss along the blade, as on hair: how rough it is varies over the field, so the wind draws bright bands
        vec3 tang=normalize(vec3(sway.x*2.0*t,1.0,sway.y*2.0*t)), hv2=normalize(uSun-vdir);
        float th=dot(tang,hv2), gloss=mix(0.05,0.34,smoothstep(0.35,0.75,nA.a*0.5+nB.g*0.5));
        vGCol+=vec3(1.0,0.97,0.82)*pow(max(0.0,1.0-th*th),mix(14.0,40.0,gloss*3.0))*gloss*t*(1.0-uDry*0.6);
        // ambient occlusion: dark between the blades, darkest in dense clumps and where mown ground meets the tall grass
        vGCol*=mix(mix(0.74,0.6,clump),1.0,smoothstep(0.0,0.7,t+cutLawn*0.55))*(1.0-0.4*cutLawn*smoothstep(0.05,0.09,m.r));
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
    this.soft = false;   // see softEdges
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
    this.uniforms = { ...NOISE_U,
      uMask: { value: this.tex }, uMaskB: { value: new THREE.Vector4(this.x0, this.z0, 1 / (this.w * CELL), 1 / (this.h * CELL)) },
      uTer: { value: terTex }, uTerB: { value: new THREE.Vector4(ter ? ter.x0 : 0, ter ? ter.z0 : 0, ter ? ter.s : 1, 0) },
      uTerN: { value: new THREE.Vector2(ter ? ter.nx : 1, ter ? ter.nz : 1) }, uHasTer: { value: ter ? 1 : 0 },
      uCam: { value: new THREE.Vector3() }, uTime: { value: 0 }, uTall: { value: 0 }, uSun: { value: new THREE.Vector3(0, 1, 0) }, uDry: { value: 0 },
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
      const k = (j * this.w + i) * 4; if (this.data[k] <= (this.soft ? cutB : minB)) continue;
      const cx = this.x0 + (i + 0.5) * CELL - x, cz = this.z0 + (j + 0.5) * CELL - z;
      const al = cx * fx + cz * fz, ac = cx * fz - cz * fx;
      if (this.soft && active) {
        // the mask becomes a distance to the edge of the cut, so the filtered texture draws a straight line at any angle
        const d = Math.max(Math.abs(al) - hl, Math.abs(ac) - hw), old = this.data[k]; if (d > CELL * 1.5) continue;
        const v = Math.max(cutB, Math.round(EDGE + d / CELL * RAMP)); if (v >= old) continue;
        if (d <= 0) { touched++; if (old > EDGE) { cut++; this.cutCells++; if (pts.length < maxPts) pts.push(cx + x, cz + z, ac >= 0 ? 1 : -1, MAX_H * 0.6); } }
        this.data[k] = v; if (old > EDGE) this.data[k + 1] = dirB; if (d <= 0) this.data[k + 2] = burn ? 255 : 0;
        this.mark(i, j); continue;
      }
      if (Math.abs(al) > hl || Math.abs(ac) > hw) continue;
      touched++;
      if (!active) continue;
      if (this.data[k] > cutB + 6) { cut++; this.cutCells++; if (pts.length < maxPts) pts.push(cx + x, cz + z, ac >= 0 ? 1 : -1, this.data[k] / 255 * MAX_H); }
      this.data[k] = cutB; this.data[k + 1] = dirB; this.data[k + 2] = burn ? 255 : 0;
      this.mark(i, j);
    }
    return { cut, touched, pts };
  }

  /**
   * Soft edges: the mask holds how far a cell is from the edge of a cut (EDGE = on it) instead of cut or not, so
   * strips get straight edges although a cell is half a metre. tall: mask height (0..1) of the grass beside a cut.
   * Also softens what is mown already, such as a loaded field.
   */
  softEdges(tall) {
    this.soft = true; this.uniforms.uTall.value = tall;
    const D = this.data, w = this.w, on = (k) => D[k * 4] > 0 && D[k * 4] <= EDGE;
    for (let j = 1; j < this.h - 1; j++) for (let i = 1; i < w - 1; i++) {
      const k = j * w + i; if (D[k * 4] <= EDGE) continue;
      if (on(k - 1) || on(k + 1) || on(k - w) || on(k + w)) D[k * 4] = Math.min(D[k * 4], EDGE + RAMP * 0.5);
      else if (on(k - w - 1) || on(k - w + 1) || on(k + w - 1) || on(k + w + 1)) D[k * 4] = Math.min(D[k * 4], EDGE + RAMP);
    }
    this.tex.clearUpdateRanges(); this.tex.needsUpdate = true;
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
    // the materials are kept: a new one would have to compile its shaders again, in the middle of a ride
    for (const m of this.meshes) { m.parent && m.parent.remove(m); m.geometry.dispose(); }
    this.meshes = []; this.mats ??= {};
    const mk = (kind, n, sp, r0, r1, segs, width) => {
      const g = bladeGeometry(segs), T = n / TILE, tiles = [], mid = n / 2, size = TILE * sp;
      for (let j = 0; j < T; j++) for (let i = 0; i < T; i++) {
        const x = i * TILE, z = j * TILE, d = Math.hypot(x + TILE / 2 - mid, z + TILE / 2 - mid) * sp;
        if (d - size * 0.75 < r1 && d + size * 0.75 > r0 * 0.45) tiles.push({ x, z, d });   // the ring this layer covers
      }
      tiles.sort((a, b) => a.d - b.d);
      const at = new THREE.InstancedBufferAttribute(new Float32Array(tiles.length * 2), 2, false, TILE * TILE); at.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute('aTile', at); g.instanceCount = 0;
      const M = (this.mats[kind] ??= (() => { const own = { uN: { value: 0 }, uSp: { value: 0 }, uR0: { value: 0 }, uR1: { value: 0 }, uWidth: { value: 0 } }; return { own, mat: bladeMaterial({ ...this.uniforms, ...own }, kind) }; })());
      M.own.uN.value = n; M.own.uSp.value = sp; M.own.uR0.value = r0; M.own.uR1.value = r1; M.own.uWidth.value = width;
      const mesh = new THREE.Mesh(g, M.mat);
      mesh.frustumCulled = false; mesh.receiveShadow = kind !== 'f';   // the far layer lies outside the shadow map
      mesh.userData.t = { tiles, at, n, sp }; parent.add(mesh); this.meshes.push(mesh);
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

  /** Ground height at a point, for the tile boxes. */
  groundY(x, z) {
    const u = this.uniforms; if (!u.uHasTer.value) return 0;
    const b = u.uTerB.value, n = u.uTerN.value, i = Math.min(n.x - 1, Math.max(0, Math.round((x - b.x) / b.z))), j = Math.min(n.y - 1, Math.max(0, Math.round((z - b.y) / b.z)));
    return this.terTex.image.data[j * n.x + i];
  }

  /** Picks the tiles the camera sees. */
  cull(camera) {
    camera.updateMatrixWorld(); _fr.setFromProjectionMatrix(_pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const c = camera.position, hilly = this.uniforms.uHasTer.value > 0.5;
    for (const m of this.meshes) {
      const { tiles, at, n, sp } = m.userData.t, a = at.array, size = TILE * sp, cx = Math.floor(c.x / sp) - Math.floor(n / 2), cz = Math.floor(c.z / sp) - Math.floor(n / 2);
      const up = hilly ? size * 0.8 + 1 : 0.2;   // the ground may rise or fall about 45 degrees within a tile
      let k = 0;
      for (const t of tiles) {
        const x = (cx + t.x) * sp, z = (cz + t.z) * sp, y = this.groundY(x + size / 2, z + size / 2);
        _box.min.set(x - 1.5, y - up, z - 1.5); _box.max.set(x + size + 1.5, y + up + 2.2, z + size + 1.5);   // 1.5 m: leaning and swaying blades
        if (_fr.intersectsBox(_box)) { a[k * 2] = t.x; a[k * 2 + 1] = t.z; k++; }
      }
      m.geometry.instanceCount = k * TILE * TILE; m.visible = k > 0;
      at.clearUpdateRanges(); at.addUpdateRange(0, k * 2); at.needsUpdate = true;
    }
  }

  update(camera, time, sunDir) {
    const cam = camera.position; this.cull(camera);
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
