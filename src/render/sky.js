// The sky: an HDR sky computed from noise (no image file). Brighter than white around the sun and on cloud edges.
// The same sky is baked once into an environment map, which is what glossy surfaces reflect (see the roughness in world/textures.js).
import * as THREE from 'three';
import { NOISE_U } from './noise.js';
import { SUN_DIR } from './surface.js';

export const SKY_U = { top: { value: new THREE.Color(0x3f7fc8) }, hor: { value: new THREE.Color(0xd6e2e6) }, uSkyT: { value: 0 }, ...NOISE_U };

/** vec3 hkSky(direction, sun disc 0..1). Needs the uniforms in SKY_U. */
export const SKY_GLSL = /* glsl */`
uniform vec3 top; uniform vec3 hor; uniform float uSkyT; uniform sampler2D uNA; uniform sampler2D uNB;
const vec3 HK_SUN=vec3(${SUN_DIR.toArray().map((v) => v.toFixed(5)).join(',')});
float hkCloud(vec2 p){ vec2 w=uSkyT*vec2(0.0011,0.0006);
  return texture2D(uNB,p*0.06+w).b*0.62+texture2D(uNA,p*0.16+w*2.5).a*0.38; }
vec3 hkSky(vec3 d, float disc){
  float h=max(d.y,0.0), s=max(dot(d,HK_SUN),0.0);
  vec3 c=mix(hor,top,pow(h,0.5));
  c+=vec3(1.0,0.92,0.75)*(pow(s,350.0)*0.9*disc+pow(s,24.0)*0.28);
  float sunD=smoothstep(0.99925,0.99955,s)*9.0*disc;
  if(d.y>0.03){
    vec2 p=d.xz/(d.y+0.16);                                    // a flat layer of cloud, curved down at the horizon
    float n=hkCloud(p), dens=smoothstep(0.53,0.74,n)*smoothstep(0.03,0.2,d.y);
    float lit=clamp(0.55+(n-hkCloud(p+HK_SUN.xz*0.3))*2.6,0.0,1.0);   // thinner toward the sun = the sunny side
    vec3 cl=mix(mix(hor,top,0.35)*0.8,vec3(1.45,1.38,1.25),lit)+vec3(1.0,0.85,0.6)*pow(s,12.0)*1.6*(1.0-dens*0.7);
    c=mix(c,cl,dens*0.88); sunD*=1.0-dens*0.95;
  }
  return c+vec3(1.0,0.92,0.75)*sunD;
}
`;

const mesh = (disc) => {
  const m = new THREE.Mesh(new THREE.SphereGeometry(300, 32, 16), new THREE.ShaderMaterial({
    uniforms: SKY_U,
    vertexShader: 'varying vec3 vD;void main(){vD=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
    fragmentShader: SKY_GLSL + `varying vec3 vD;void main(){vec3 d=normalize(vD);vec3 c=hkSky(d,${disc ? '1.0' : '0.0'});${disc ? '' : 'c=mix(c,vec3(0.10,0.15,0.05),smoothstep(0.02,-0.08,d.y));'}gl_FragColor=vec4(c,1.0);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}`,
    side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false }));
  m.renderOrder = -1; m.frustumCulled = false; return m;
};
export function createSky() { return mesh(true); }

/** The sky as an environment map, blurred for each roughness. The sun itself is left out: the directional light is the sun. */
let envScene = null, last = null;
export function skyEnvironment(renderer) {
  if (!envScene) { envScene = new THREE.Scene(); envScene.add(mesh(false)); }
  const g = new THREE.PMREMGenerator(renderer), rt = g.fromScene(envScene, 0, 0.1, 500, { size: 128 }); g.dispose();
  const old = last; last = rt; if (old) setTimeout(() => old.dispose(), 1000);
  return rt.texture;
}
