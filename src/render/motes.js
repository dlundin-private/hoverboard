// Seed fluff and pollen in the air around the camera (snowflakes in snowy places). Everything moves on the GPU:
// each grain has a fixed place in a box that repeats around the camera and drifts with the wind.
import * as THREE from 'three';
import { SUN_DIR } from './surface.js';

export function createMotes(n) {
  const p = new Float32Array(n * 3), s = new Float32Array(n);
  for (let i = 0; i < n; i++) { p[i * 3] = Math.random(); p[i * 3 + 1] = Math.random(); p[i * 3 + 2] = Math.random(); s[i] = Math.random(); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('aS', new THREE.BufferAttribute(s, 1));
  const u = { uT: { value: 0 }, uH: { value: 600 }, uG: { value: 0 }, uSnow: { value: 0 } };
  const m = new THREE.Points(g, new THREE.ShaderMaterial({
    uniforms: u, transparent: true, depthWrite: false,
    vertexShader: `attribute float aS; uniform float uT; uniform float uH; uniform float uG; uniform float uSnow; varying float vA; varying float vL;
      void main(){ const vec3 B=vec3(36.0,9.0,36.0); float t=uT*(0.6+aS);
        vec3 q=position*B+vec3(t*1.1+sin(t*0.9+aS*40.0)*0.7, mix(sin(t*0.7+aS*60.0)*0.6,-t*1.3,uSnow), t*0.6+cos(t*0.8+aS*25.0)*0.7);
        vec3 c=vec3(cameraPosition.x,uG+4.7,cameraPosition.z), w=c+mod(q-c,B)-B*0.5;
        vec4 mv=viewMatrix*vec4(w,1.0); gl_Position=projectionMatrix*mv; float d=-mv.z;
        float size=mix(0.022,0.05,aS*aS)*(1.0+uSnow*0.4); gl_PointSize=clamp(size*projectionMatrix[1][1]*uH*0.5/max(d,0.1),1.0,14.0);
        vL=pow(max(dot(normalize(w-cameraPosition),vec3(${SUN_DIR.toArray().map((v) => v.toFixed(4)).join(',')})),0.0),4.0);
        vA=smoothstep(0.8,2.5,d)*(1.0-smoothstep(11.0,17.5,d)); }`,
    fragmentShader: `varying float vA; varying float vL; void main(){ float r=length(gl_PointCoord-0.5)*2.0; float a=vA*(1.0-smoothstep(0.35,1.0,r))*(0.34+0.6*vL); if(a<0.01)discard;
      gl_FragColor=vec4(vec3(1.0,0.97,0.86)*(0.75+1.6*vL),a);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      }` }));
  m.frustumCulled = false; m.renderOrder = 5;
  return { mesh: m, update(t, height, ground, snow) { u.uT.value = t; u.uH.value = height; u.uG.value = ground; u.uSnow.value = snow ? 1 : 0; } };
}
