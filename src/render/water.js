// Flat water with a planar reflection: the scene is drawn once more from below the surface into a small picture,
// only while the water is in view. Grass blades are left out of it (they would double the heaviest work).
// With the reflection off (slow devices) the water mirrors the sky only, computed in the shader.
import * as THREE from 'three';
import { SKY_GLSL, SKY_U } from './sky.js';

const _v = new THREE.Vector3(), _fr = new THREE.Frustum(), _m = new THREE.Matrix4(), _pl = new THREE.Plane(), _cp = new THREE.Vector4(), _q = new THREE.Vector4();

export class Water {
  /** y: water level; wet: points on the water, 30 m apart; size: side of the square it covers; scale: size of the reflection picture relative to the screen. */
  constructor(y, wet, size, scale) {
    this.y = y; this.wet = wet; this.on = true; this.scale = scale;
    this.rt = new THREE.WebGLRenderTarget(8, 8, { type: THREE.HalfFloatType });
    this.cam = new THREE.PerspectiveCamera();
    this.sphere = new THREE.Sphere(new THREE.Vector3(), 22);
    this.u = { ...SKY_U, tRefl: { value: this.rt.texture }, uMat: { value: new THREE.Matrix4() }, uOn: { value: 1 }, uT: { value: 0 }, ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog) };
    const g = new THREE.PlaneGeometry(size, size, 12, 12).rotateX(-Math.PI / 2);
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: this.u, fog: true,
      vertexShader: `varying vec4 vR; varying vec3 vW; uniform mat4 uMat;
        #include <fog_pars_vertex>
        void main(){ vec4 w=modelMatrix*vec4(position,1.0); vW=w.xyz; vR=uMat*w; vec4 mvPosition=viewMatrix*w; gl_Position=projectionMatrix*mvPosition;
        #include <fog_vertex>
        }`,
      fragmentShader: SKY_GLSL + `varying vec4 vR; varying vec3 vW; uniform sampler2D tRefl; uniform float uOn; uniform float uT;
        #include <fog_pars_fragment>
        float wave(vec2 p){ return texture2D(uNA,p*0.021+uT*vec2(0.006,0.004)).r*0.6+texture2D(uNA,p*0.047-uT*vec2(0.007,-0.009)).g*0.16+texture2D(uNB,p*0.05+uT*vec2(0.003,-0.004)).r*0.3; }
        void main(){
          vec3 V=vW-cameraPosition; float dist=length(V); V/=dist;
          float e=0.25, w0=wave(vW.xz), calm=1.0/(1.0+dist*0.012);
          vec2 g=vec2(wave(vW.xz+vec2(e,0.0))-w0,wave(vW.xz+vec2(0.0,e))-w0)*0.3*calm;
          vec3 N=normalize(vec3(-g.x,1.0,-g.y));
          float fres=0.03+0.97*pow(1.0-max(dot(-V,N),0.0),5.0);
          vec3 R=reflect(V,N); R.y=abs(R.y);
          vec3 refl=uOn>0.5?texture2D(tRefl,clamp(vR.xy/vR.w+g*0.35,0.002,0.998)).rgb:hkSky(R,0.0);
          float s=max(dot(R,HK_SUN),0.0);
          vec3 deep=mix(vec3(0.015,0.060,0.055),vec3(0.035,0.11,0.085),w0);
          vec3 c=mix(deep,refl,clamp(fres*1.25+0.05,0.0,1.0))+vec3(1.0,0.86,0.6)*(pow(s,900.0)*14.0+pow(s,90.0)*0.35);   // sun glitter
          gl_FragColor=vec4(c,1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }` }));
    this.mesh.position.y = y; this.mesh.visible = wet.length > 0;
    this.mesh.userData.dispose = () => this.rt.dispose();
  }

  /** Draws the reflection. hide: objects left out of it; sky follows the camera. */
  update(renderer, scene, camera, t, hide, sky) {
    this.u.uT.value = t;
    const use = this.on && camera.position.y > this.y + 0.02; this.u.uOn.value = use ? 1 : 0; if (!use) return false;
    camera.updateMatrixWorld();
    _fr.setFromProjectionMatrix(_m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const far2 = (scene.fog.far * 0.85) ** 2;
    if (!this.wet.some((q) => q.distanceToSquared(camera.position) < far2 && (this.sphere.center.copy(q), _fr.intersectsSphere(this.sphere)))) return false;
    const sz = renderer.getDrawingBufferSize(_q), w = Math.max(64, Math.round(sz.x * this.scale)), h = Math.max(64, Math.round(sz.y * this.scale));
    if (this.rt.width !== w || this.rt.height !== h) this.rt.setSize(w, h);
    // the camera mirrored in the surface
    const c = this.cam, e = camera.matrixWorld.elements;
    c.position.setFromMatrixPosition(camera.matrixWorld); const px = c.position.x, pz = c.position.z; c.position.y = 2 * this.y - c.position.y;
    c.up.set(e[4], -e[5], e[6]); c.lookAt(_v.set(px - e[8], c.position.y + e[9], pz - e[10]));
    c.far = camera.far; c.updateMatrixWorld(); c.projectionMatrix.copy(camera.projectionMatrix);
    this.u.uMat.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(c.projectionMatrix).multiply(c.matrixWorldInverse);
    // the near plane becomes the water surface (Lengyel's oblique clipping), so nothing below it shows
    _pl.setFromNormalAndCoplanarPoint(_v.set(0, 1, 0), new THREE.Vector3(px, this.y - 0.02, pz)).applyMatrix4(c.matrixWorldInverse);
    _cp.set(_pl.normal.x, _pl.normal.y, _pl.normal.z, _pl.constant); const p = c.projectionMatrix.elements;
    _q.set((Math.sign(_cp.x) + p[8]) / p[0], (Math.sign(_cp.y) + p[9]) / p[5], -1, (1 + p[10]) / p[14]); _cp.multiplyScalar(2 / _cp.dot(_q));
    p[2] = _cp.x; p[6] = _cp.y; p[10] = _cp.z + 1; p[14] = _cp.w; c.projectionMatrixInverse.copy(c.projectionMatrix).invert();

    const vis = hide.map((o) => o.visible), rt0 = renderer.getRenderTarget(), auto = renderer.shadowMap.autoUpdate;
    for (const o of hide) o.visible = false; this.mesh.visible = false; sky.position.copy(c.position);
    renderer.shadowMap.autoUpdate = false; renderer.setRenderTarget(this.rt); renderer.render(scene, c); renderer.setRenderTarget(rt0); renderer.shadowMap.autoUpdate = auto;
    hide.forEach((o, i) => { o.visible = vis[i]; }); this.mesh.visible = true; sky.position.copy(camera.position);
    return true;
  }
}
