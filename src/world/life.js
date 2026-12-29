// Life in the rider's wake: riding with flow through tall grass leaves flowers growing in the mown
// strip, seeds drifting in the air and now and then a butterfly. Everything is animated on the GPU
// from a birth time; the CPU only writes an instance when something is spawned. Old ones are reused.
import * as THREE from 'three';

const NOISE = 'float lh(float n){return fract(sin(n*12.9898)*43758.5453);}';

function flowerMesh(n, uT) {
  // a stem and six petals; w (aPart) is 0 for the stem, 1 for petals, 2 for the centre
  const pos = [], part = [];
  pos.push(-0.008, 0, 0, 0.008, 0, 0, 0, 1, 0); part.push(0, 0, 0);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2, d = 0.5, at = (r, b, y) => [Math.cos(b) * r, y, Math.sin(b) * r];
    const L = at(0.085, a + d, 1.05), R = at(0.085, a - d, 1.05), tip = at(0.13, a, 1.12);
    pos.push(0, 1, 0, ...L, ...R, ...L, ...tip, ...R); part.push(2, 1, 1, 1, 1, 1);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 1));
  const a = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(THREE.DynamicDrawUsage);   // x, y, z, birth
  g.setAttribute('aAt', a); g.instanceCount = 0;
  const mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uT = uT;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\nattribute float aPart; attribute vec4 aAt; uniform float uT; varying vec3 vFl; ${NOISE}`)
      .replace('#include <begin_vertex>', `
        float s=lh(aAt.x+aAt.z*1.7), s2=lh(floor(aAt.x*0.25)+floor(aAt.z*0.25)*7.3+3.1+0.25*step(0.8,s));   // one kind per patch, with a few strays
        float q=clamp((uT-aAt.w)/1.3,0.0,1.0), gr=q*q*(3.0-2.0*q)*(1.0+0.25*sin(q*3.1416));   // grows with a little overshoot
        float hh=(0.2+0.22*s)*min(gr,1.1);
        gr*=1.0+clamp((distance(aAt.xyz,cameraPosition)-8.0)/30.0,0.0,1.3)*step(0.5,aPart);   // heads a little larger far off, so the trail reads
        float hs=gr*(1.0+0.6*s);
        vec3 transformed=vec3(position.x*hs,position.y*hh,position.z*hs);
        if(aPart>0.5){ // heads tilt up on their stems, each its own way, so they show from riding height too
          float ta=0.7+0.5*s, ya=s*40.0; vec3 q3=vec3(position.x*hs,(position.y-1.0)*hs*0.35,position.z*hs);
          q3=vec3(q3.x,q3.y*cos(ta)-q3.z*sin(ta),q3.y*sin(ta)+q3.z*cos(ta));
          transformed=vec3(q3.x*cos(ya)+q3.z*sin(ya),hh+q3.y,-q3.x*sin(ya)+q3.z*cos(ya)); }
        float bend=sin(uT*1.6+aAt.x*0.5)*0.05*position.y; transformed.x+=bend*gr; transformed+=aAt.xyz;
        vec3 pet=s2<0.35?vec3(1.0,0.97,0.88):s2<0.6?vec3(1.0,0.55,0.01):s2<0.8?vec3(0.33,0.16,0.85):vec3(0.90,0.09,0.10);
        vFl=aPart<0.5?vec3(0.20,0.42,0.12):aPart<1.5?pet:vec3(0.95,0.68,0.12);
      `);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vFl;').replace('#include <color_fragment>', 'diffuseColor.rgb*=vFl*(gl_FrontFacing?1.0:0.85);')
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal=normalize(vNormal);');   // backs are lit like fronts, not black
  };
  mat.customProgramCacheKey = () => 'hk-life-flower';
  return new THREE.Mesh(g, mat);
}

function moteMesh(n, uT, uScale) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('aVel', new THREE.BufferAttribute(new Float32Array(n * 4), 4).setUsage(THREE.DynamicDrawUsage));   // vx, vy, vz, birth
  g.setDrawRange(0, 0);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uT, uScale }, transparent: true, depthWrite: false,
    vertexShader: `attribute vec4 aVel; uniform float uT; uniform float uScale; varying float vA;
      void main(){ float a=uT-aVel.w, k=(1.0-exp(-1.4*a))/1.4; vec3 p=position+aVel.xyz*k;
        p.y+=0.35*a; p.x+=sin(a*1.3+position.z)*0.35*min(1.0,a); p.z+=cos(a*1.1+position.x)*0.35*min(1.0,a);
        vA=smoothstep(0.0,0.3,a)*(1.0-smoothstep(2.6,4.5,a)); vec4 mv=modelViewMatrix*vec4(p,1.0);
        gl_Position=vA<=0.0?vec4(2.0,2.0,2.0,1.0):projectionMatrix*mv; gl_PointSize=clamp(uScale*0.045/max(0.5,-mv.z),1.0,9.0); }`,
    fragmentShader: `varying float vA; void main(){ float d=length(gl_PointCoord-0.5); if(d>0.5) discard;
      gl_FragColor=vec4(vec3(1.0,0.86,0.45),vA*0.75*(1.0-smoothstep(0.15,0.5,d)));
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      }`,
  });
  return new THREE.Points(g, mat);
}

function butterflyMesh(n, uT) {
  const pos = [], side = [];
  for (const s of [-1, 1]) {
    pos.push(0, 0, 0.05, s * 0.11, 0, 0.09, s * 0.1, 0, -0.01, 0, 0, 0.03, s * 0.1, 0, -0.01, s * 0.05, 0, -0.08);
    side.push(0, s, s, 0, s, s);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aSide', new THREE.Float32BufferAttribute(side, 1));
  g.setAttribute('aAt', new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('aDir', new THREE.InstancedBufferAttribute(new Float32Array(n * 2), 2).setUsage(THREE.DynamicDrawUsage));
  g.instanceCount = 0;
  const mat = new THREE.ShaderMaterial({
    uniforms: { uT }, side: THREE.DoubleSide,
    vertexShader: `attribute float aSide; attribute vec4 aAt; attribute vec2 aDir; uniform float uT; varying vec3 vC; ${NOISE}
      void main(){ float a=uT-aAt.w, s=lh(aAt.x+aAt.z); float flap=sin(a*(15.0+6.0*s))*1.1;
        vec3 p=position; p.y=abs(position.x)*sin(flap); p.x*=cos(flap);
        float yaw=atan(aDir.x,aDir.y)+sin(a*1.4+s*6.0)*0.8; p=vec3(p.x*cos(yaw)+p.z*sin(yaw),p.y,-p.x*sin(yaw)+p.z*cos(yaw));
        p*=smoothstep(0.0,0.4,a)*(1.0-smoothstep(7.0,8.5,a));
        vec3 c=aAt.xyz+vec3(aDir.x,0.0,aDir.y)*a; c.x+=sin(a*1.4+s*6.0)*0.8; c.z+=cos(a*1.2+s*4.0)*0.8; c.y+=1.6*(1.0-exp(-a*0.6))+sin(a*3.1)*0.15+a*0.12;
        vC=(s<0.4?vec3(0.98,0.70,0.14):s<0.7?vec3(0.92,0.92,0.86):vec3(0.35,0.55,0.92))*(abs(aSide)>0.5?1.0:0.35);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(c+p,1.0); }`,
    fragmentShader: `varying vec3 vC; void main(){ gl_FragColor=vec4(vC*0.8,1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      }`,
  });
  return new THREE.Mesh(g, mat);
}

export class Life {
  constructor(scene, phone) {
    this.uT = { value: 0 }; this.uScale = { value: 800 };
    this.nF = phone ? 360 : 900; this.nM = phone ? 100 : 240; this.nB = phone ? 8 : 14;
    this.flowers = flowerMesh(this.nF, this.uT); this.motes = moteMesh(this.nM, this.uT, this.uScale); this.flies = butterflyMesh(this.nB, this.uT);
    for (const m of [this.flowers, this.motes, this.flies]) { m.frustumCulled = false; m.visible = false; scene.add(m); }
    this.clear();
  }

  clear() { this.f = this.m = this.b = 0; this.lastM = this.lastB = -99; for (const o of [this.flowers, this.motes, this.flies]) o.visible = false; }

  flower(x, y, z) {
    const g = this.flowers.geometry, a = g.attributes.aAt; a.setXYZW(this.f % this.nF, x, y, z, this.uT.value + 0.5 + Math.random() * 0.8); a.needsUpdate = true;
    this.f++; g.instanceCount = Math.min(this.f, this.nF); this.flowers.visible = true;
  }

  mote(x, y, z, vx, vy, vz) {
    const g = this.motes.geometry, i = this.m % this.nM; g.attributes.position.setXYZ(i, x, y, z); g.attributes.aVel.setXYZW(i, vx, vy, vz, this.uT.value);
    g.attributes.position.needsUpdate = g.attributes.aVel.needsUpdate = true;
    this.m++; g.setDrawRange(0, Math.min(this.m, this.nM)); this.lastM = this.uT.value;
  }

  butterfly(x, y, z, dx, dz) {
    const g = this.flies.geometry, i = this.b % this.nB; g.attributes.aAt.setXYZW(i, x, y, z, this.uT.value); g.attributes.aDir.setXY(i, dx, dz);
    g.attributes.aAt.needsUpdate = g.attributes.aDir.needsUpdate = true;
    this.b++; g.instanceCount = Math.min(this.b, this.nB); this.lastB = this.uT.value;
  }

  update(t, viewH) {
    this.uT.value = t; this.uScale.value = viewH;
    this.motes.visible = t - this.lastM < 5; this.flies.visible = t - this.lastB < 9;
  }
}
