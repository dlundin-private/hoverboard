// Post-processing (pmndrs postprocessing, zlib; N8AO, CC0): ambient occlusion darkens corners,
// the ground under bushes and the foot of walls, SMAA smooths the edges, and the filmic tone
// mapping moves here from the renderer. Used only when the GPU has room (see the adaptive quality
// in game.js); otherwise the game renders straight to the screen as before.
import * as THREE from 'three';
import { EffectComposer, RenderPass, EffectPass, SMAAEffect, ToneMappingEffect, ToneMappingMode, Effect, EffectAttribute } from 'postprocessing';
import { N8AOPostPass } from 'n8ao';
import { SUN_DIR } from './surface.js';

// Motion blur and light shafts in one pass, before tone mapping.
// Blur: each pixel's place in the world (from its depth) is looked up in the previous frame's camera; the picture is
// smeared along the difference. The rider is left sharp (a sphere around uKeep). Shafts: from each pixel towards the
// sun, how much open sky is there? What stands in the way leaves dark streaks in the glow.
class LightAndMotion extends Effect {
  constructor() {
    super('LightAndMotion', /* glsl */`
      uniform mat4 uInv; uniform mat4 uPrev; uniform vec4 uKeep; uniform float uBlur; uniform vec3 uSunS;
      vec3 wpos(vec2 uv,float d){ vec4 p=uInv*vec4(vec3(uv,d)*2.0-1.0,1.0); return p.xyz/p.w; }
      float ign(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(0.06711056,0.00583715)))); }
      void mainImage(const in vec4 inputColor,const in vec2 uv,const in float depth,out vec4 outputColor){
        vec3 c=inputColor.rgb; float n=ign(gl_FragCoord.xy);
        vec3 w=wpos(uv,depth);
        if(uBlur>0.0&&distance(w,uKeep.xyz)>uKeep.w){
          vec4 q=uPrev*vec4(w,1.0); vec2 v=(uv-(q.xy/q.w*0.5+0.5))*uBlur; float l=length(v); v*=min(1.0,0.03/max(l,1e-5));
          if(l>0.0007&&q.w>0.0){ float k=1.0;
            for(int i=0;i<7;i++){ vec2 u=uv+v*((float(i)+n)/7.0-0.5); if(u.x<0.0||u.y<0.0||u.x>1.0||u.y>1.0)continue;
              if(distance(wpos(u,readDepth(u)),uKeep.xyz)<uKeep.w)continue; c+=min(textureLod(inputBuffer,u,0.0).rgb,vec3(4.0)); k+=1.0; }
            c/=k; } }
        if(uSunS.z>0.0){ vec2 to=uSunS.xy-uv; float a=0.0,wt=1.0,sum=0.0; vec2 st=to/18.0*min(1.0,0.75/max(length(to),1e-4));
          for(int i=0;i<18;i++){ vec2 u=uv+st*(float(i)+n); float open=(u.x<0.0||u.y<0.0||u.x>1.0||u.y>1.0)?0.6:step(0.99999,readDepth(u)); a+=open*wt; sum+=wt; wt*=0.95; }
          float near=exp(-2.2*length(to*vec2(resolution.x/resolution.y,1.0))); a/=sum;
          c+=vec3(1.0,0.82,0.52)*a*a*near*uSunS.z*0.26; }
        outputColor=vec4(c,inputColor.a);
      }`, { attributes: EffectAttribute.DEPTH | EffectAttribute.CONVOLUTION, uniforms: new Map([
      ['uInv', new THREE.Uniform(new THREE.Matrix4())], ['uPrev', new THREE.Uniform(new THREE.Matrix4())], ['uKeep', new THREE.Uniform(new THREE.Vector4(0, -1e4, 0, 1))],
      ['uBlur', new THREE.Uniform(0)], ['uSunS', new THREE.Uniform(new THREE.Vector3())]]) });
    this.vp = new THREE.Matrix4(); this.fresh = true; this.at = new THREE.Vector3();
  }
  /** Before each frame: camera, seconds since the last frame, blur strength 0..1 and what stays sharp. */
  aim(camera, dt, strength, keep) {
    const u = this.uniforms, prev = u.get('uPrev').value, s = new THREE.Vector3();
    camera.updateMatrixWorld(); prev.copy(this.vp); this.vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); u.get('uInv').value.copy(this.vp).invert();
    const jump = camera.position.distanceTo(this.at) > 4; this.at.copy(camera.position);   // a cut, not a movement
    // a shutter open 1/140 s, whatever the frame rate
    u.get('uBlur').value = this.fresh || jump || dt <= 0 ? 0 : strength * Math.min(1, 1 / 140 / dt); this.fresh = false;
    u.get('uKeep').value.set(keep.x, keep.y, keep.z, 1.5);
    s.copy(camera.position).addScaledVector(SUN_DIR, 100).applyMatrix4(camera.matrixWorldInverse); const front = Math.min(1, Math.max(0, -s.z / 40));
    s.applyMatrix4(camera.projectionMatrix); u.get('uSunS').value.set(s.x * 0.5 + 0.5, s.y * 0.5 + 0.5, front);
  }
}

export function createPost(renderer, scene, camera) {
  const size = renderer.getSize(new THREE.Vector2());
  const composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType, multisampling: 0 });
  composer.addPass(new RenderPass(scene, camera));
  const ao = new N8AOPostPass(scene, camera, size.x, size.y);
  Object.assign(ao.configuration, { aoRadius: 3, distanceFalloff: 1.0, intensity: 3.2, halfRes: true, depthAwareUpsampling: true });
  ao.setQualityMode('Low');
  composer.addPass(ao);
  const light = new LightAndMotion();
  composer.addPass(new EffectPass(camera, light));
  composer.addPass(new EffectPass(camera, new SMAAEffect(), new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC })));
  let on = false;
  return {
    get on() { return on; },
    ao,
    /** Turn on or off. The renderer keeps its ACES setting: three.js does not tone map when drawing
     *  into the composer's buffers, and the ToneMappingEffect uses the renderer's exposure, so
     *  switching needs no shader recompiles. */
    set(v) { on = !!v; light.fresh = true; },
    aim(dt, strength, keep) { light.aim(camera, dt, strength, keep); },
    render(dt) { composer.render(dt); },
    setSize(w, h) { composer.setSize(w, h, false); },
  };
}
