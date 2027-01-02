// Changes to three.js' shared shader chunks, so every material gets them: soft shadows, the colour grade and
// sunlit haze. Import this before any material is compiled. Also GLSL that the game's own materials add:
// ambient occlusion, roughness and light that shines through leaves.
import * as THREE from 'three';

const TOUCH = typeof window !== 'undefined' && window.matchMedia('(pointer:coarse)').matches;
/** Direction to the sun, the only one: disc, light, shadows, haze and the glow through leaves all use it. */
export const SUN_DIR = new THREE.Vector3(0.5, 0.42, 0.76).normalize();
const SUN = `vec3(${SUN_DIR.toArray().map((v) => v.toFixed(5)).join(',')})`;
export const SHADOW_R = 40, SHADOW_NEAR = 1, SHADOW_FAR = 400;

function patch(chunk, from, to) {
  const s = THREE.ShaderChunk[chunk], r = s.replace(from, to);
  if (r === s) console.warn('hoverklipp: shader chunk ' + chunk + ' has changed in this version of three.js');
  THREE.ShaderChunk[chunk] = r;
}

// ---------- soft shadows
// The edge is sharp where something stands on the ground and widens with the distance to what casts the shadow.
// The map only answers "is anything closer than z?", so a few wide samples with z moved 2.5 m towards the sun tell
// whether the caster is far away. The receiver's own slope is followed, so wide samples do not shade the surface itself.
{
  const N = TOUCH ? 5 : 16, F = TOUCH ? 3 : 4, box = (2 * SHADOW_R).toFixed(1), range = (SHADOW_FAR - SHADOW_NEAR).toFixed(1);
  patch('shadowmap_pars_fragment', 'bool inFrustum =', `vec3 hkX = dFdx( shadowCoord.xyz ), hkY = dFdy( shadowCoord.xyz );
			float hkDet = hkX.x * hkY.y - hkX.y * hkY.x;
			vec2 hkG = abs( hkDet ) > 1e-15 ? clamp( vec2( hkY.y * hkX.z - hkX.y * hkY.z, hkX.x * hkY.z - hkY.x * hkX.z ) / hkDet, -0.7, 0.7 ) : vec2( 0.0 );
			bool inFrustum =`);
  patch('shadowmap_pars_fragment', /vec2 texelSize = vec2\( 1\.0 \) \/ shadowMapSize;[\s\S]*?\) \* 0\.2;/, `float phi = interleavedGradientNoise( gl_FragCoord.xy ) * PI2;
				float far = 0.0;
				for ( int i = 0; i < ${F}; i ++ ) { vec2 o = vogelDiskSample( i, ${F}, phi ) * ( 0.3 / ${box} ); far += 1.0 - texture( shadowMap, vec3( shadowCoord.xy + o, shadowCoord.z + dot( hkG, o ) - 2.5 / ${range} ) ); }
				float wide = mix( ${TOUCH ? '0.09' : '0.05'}, 0.3, smoothstep( 0.0, 1.0, far * ${(1.6 / F).toFixed(3)} ) ) / ${box};
				shadow = 0.0;
				for ( int i = 0; i < ${N}; i ++ ) { vec2 o = vogelDiskSample( i, ${N}, phi ) * wide; shadow += texture( shadowMap, vec3( shadowCoord.xy + o, shadowCoord.z + dot( hkG, o ) ) ); }
				shadow /= ${N}.0;`);
  // they fade out toward the edge of the map instead of ending at a line that moves with the player
  patch('shadowmap_pars_fragment', /(float getShadow\([\s\S]*?)return mix\( 1\.0, shadow, shadowIntensity \);/g,
    '$1vec2 hkE=abs(shadowCoord.xy-0.5)*2.0;return mix(1.0,shadow,shadowIntensity*(1.0-smoothstep(0.75,0.97,max(hkE.x,hkE.y))));');
}

// ---------- the sky map lights glossy surfaces only; the hemisphere light already stands for the soft light from the sky
patch('lights_fragment_maps', 'iblIrradiance += getIBLIrradiance( geometryNormal );', '');

// ---------- colour grade, inside the tone mapping, so phones (no post-processing) get it too
patch('tonemapping_pars_fragment', /(vec3 ACESFilmicToneMapping\([\s\S]*?)return saturate\( color \);/, `$1color = saturate( color );
	float hkL = dot( color, vec3( 0.2126, 0.7152, 0.0722 ) ), hkS = max( color.r, max( color.g, color.b ) ) - min( color.r, min( color.g, color.b ) );
	color = mix( vec3( hkL ), color, 1.0 + 0.16 * ( 1.0 - hkS ) );                                    // dull colours gain most
	color *= mix( vec3( 0.96, 0.995, 1.05 ), vec3( 1.045, 1.005, 0.94 ), smoothstep( 0.02, 0.5, hkL ) ); // cool shadows, warm light
	color = mix( color, color * color * ( 3.0 - 2.0 * color ), 0.12 );                                 // a little contrast
	return saturate( color );`);

// ---------- sunlight in the air: haze glows toward the sun
patch('fog_pars_vertex', 'varying float vFogDepth;', 'varying float vFogDepth;\n\tvarying vec3 vFogV;');
patch('fog_vertex', 'vFogDepth = - mvPosition.z;', 'vFogDepth = - mvPosition.z;\n\tvFogV = mvPosition.xyz * mat3( viewMatrix );');
patch('fog_pars_fragment', 'varying float vFogDepth;', 'varying float vFogDepth;\n\tvarying vec3 vFogV;');
patch('fog_fragment', 'gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );', `float hkF = max( dot( normalize( vFogV ), ${SUN} ), 0.0 ); hkF *= hkF;
	gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor + vec3( 0.17, 0.11, 0.02 ) * hkF * hkF, max( fogFactor, 0.10 * hkF * hkF * smoothstep( 6.0, 90.0, vFogDepth ) ) );`);

// ---------- pieces for the game's own materials; they use the variables hkAO, hkR, hkSp (how much gloss at all) and hkT (see patterned in game.js)
export const AO_GLSL = 'reflectedLight.indirectDiffuse*=hkAO;reflectedLight.directDiffuse*=mix(1.0,hkAO,0.3);\n#ifdef STANDARD\nreflectedLight.indirectSpecular*=hkAO*hkSp;reflectedLight.directSpecular*=hkAO*hkSp;\n#endif\n';
/** Light through thin things. hkT: how thin (0..1). Strongest when looking toward the sun. */
export const SSS_GLSL = `#include <lights_fragment_end>
#if NUM_DIR_LIGHTS > 0
{ vec3 L=directionalLights[0].direction; float thru=pow(saturate(dot(geometryViewDir,-normalize(L+geometryNormal*0.3))),3.0), rim=1.0-abs(dot(geometryNormal,geometryViewDir));
  reflectedLight.directDiffuse+=diffuseColor.rgb*vec3(1.2,1.25,0.45)*directionalLights[0].color*RECIPROCAL_PI*hkT*(thru*(0.45+0.55*rim)+0.22*saturate(-dot(geometryNormal,L))); }
#endif
`;
