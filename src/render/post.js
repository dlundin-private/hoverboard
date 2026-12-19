// Post-processing (pmndrs postprocessing, zlib; N8AO, CC0): ambient occlusion darkens corners,
// the ground under bushes and the foot of walls, SMAA smooths the edges, and the filmic tone
// mapping moves here from the renderer. Used only when the GPU has room (see the adaptive quality
// in game.js); otherwise the game renders straight to the screen as before.
import * as THREE from 'three';
import { EffectComposer, RenderPass, EffectPass, SMAAEffect, ToneMappingEffect, ToneMappingMode } from 'postprocessing';
import { N8AOPostPass } from 'n8ao';

export function createPost(renderer, scene, camera) {
  const size = renderer.getSize(new THREE.Vector2());
  const composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType, multisampling: 0 });
  composer.addPass(new RenderPass(scene, camera));
  const ao = new N8AOPostPass(scene, camera, size.x, size.y);
  Object.assign(ao.configuration, { aoRadius: 3, distanceFalloff: 1.0, intensity: 5, halfRes: true, depthAwareUpsampling: true });
  ao.setQualityMode('Low');
  composer.addPass(ao);
  composer.addPass(new EffectPass(camera, new SMAAEffect(), new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC })));
  let on = false;
  return {
    get on() { return on; },
    ao,
    /** Turn on or off. The renderer keeps its ACES setting: three.js does not tone map when drawing
     *  into the composer's buffers, and the ToneMappingEffect uses the renderer's exposure, so
     *  switching needs no shader recompiles. */
    set(v) { on = !!v; },
    render(dt) { composer.render(dt); },
    setSize(w, h) { composer.setSize(w, h, false); },
  };
}
