import * as THREE from 'three';
import * as Phys from './physics/rapier.js';
import * as Places from './world/places.js';
import * as Backend from './net/backend.js';
import { fillGardens } from './world/gardens.js';
import { buildHouses, facadeMaterial } from './world/buildings.js';
import { buildLabels, numberHouses } from './world/labels.js';
import { tex as surface } from './world/textures.js';
import { isVolcanicTreeless, SPECIES, climate, treeline, pickSpecies } from './world/trees.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createRider } from './board/rider.js';
import { GrassField, polySpans, CELL as GCELL, MAX_H as GMAX } from './world/grassfield.js';
import { Eco } from './eco/eco.js';
import { PLANTS } from './eco/species.js';
import { initMinimap, setMapWorld, mapPaint, showMinimap, drawMinimap, mapLayer } from './ui/minimap.js';
import { openEditor } from './ui/editor.js';
import * as Perf from './dev/perf.js';
import { SUN_DIR, SHADOW_R, SHADOW_NEAR, SHADOW_FAR, AO_GLSL, SSS_GLSL } from './render/surface.js';
import { NOISE_U, makeHills } from './render/noise.js';
import { createSky, skyEnvironment, SKY_U } from './render/sky.js';
import { Water } from './render/water.js';
import { createMotes } from './render/motes.js';
import { createPost } from './render/post.js';
import { sfxInit, sfx, sfxLoops, sfxMute, sfxPause, sfxState } from './audio/sfx.js';
import { buildRoadGraph, makeRouteGen, buildWildGrid } from './world/routes.js';
import { Life } from './world/life.js';
import { musicFrame, musicState } from './audio/music.js';
import { loadRiderModel } from './board/riderModel.js';
import { createMount } from './board/mount.js';
// three-mesh-bvh (MIT): a bounding volume tree on the houses, so the chase camera can ray-test them every frame
import { computeBoundsTree, disposeBoundsTree, acceleratedRaycast } from 'three-mesh-bvh';
THREE.BufferGeometry.prototype.computeBoundsTree=computeBoundsTree;THREE.BufferGeometry.prototype.disposeBoundsTree=disposeBoundsTree;
// app updates (service worker): a new version is fetched in the background and switched to
// the next time the player is in the menu, never in the middle of a ride
let swUpdate=null;
if(import.meta.env.PROD&&'serviceWorker' in navigator)import('virtual:pwa-register').then(({registerSW})=>{
  const upd=registerSW({onNeedRefresh(){swUpdate=upd;if(state==='menu')upd(true)}});
}).catch(()=>{});
import { cached } from './net/cache.js';
import { lodPair, lodUpdate, lodReset, setLodRadius } from './world/lod.js';
await Phys.initPhysics();
const $=id=>document.getElementById(id);
const clamp=(v,a,b)=>v<a?a:v>b?b:v;
const hex6=n=>'#'+n.toString(16).padStart(6,'0');

function hashStr(s){let h=2166136261>>>0;for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619)>>>0}return h}
function rngFrom(seed){let a=seed>>>0;return()=>{a=(a+0x6D2B79F5)|0;let t=Math.imul(a^(a>>>15),1|a);t=(t+Math.imul(t^(t>>>7),61|t))^t;return((t^(t>>>14))>>>0)/4294967296}}
const store={get(k){try{return localStorage.getItem(k)}catch(e){return null}},set(k,v){try{localStorage.setItem(k,v)}catch(e){}}};

// ---------- renderer
const canvas=$('c');
const renderer=new THREE.WebGLRenderer({canvas,antialias:window.matchMedia('(pointer:coarse)').matches||window.devicePixelRatio<2,powerPreference:'high-performance'});
// phones render fewer pixels: start at 1.5, at most 2 (the adaptive quality raises it when there is room), at least 1.1,
// and smooth edges in hardware, which is cheap on phone GPUs
const IS_PHONE=window.matchMedia('(pointer:coarse)').matches;
const PR_CAP=Math.min(window.devicePixelRatio||1,2),PR_FLOOR=Math.min(window.devicePixelRatio||1,IS_PHONE?1.1:1);let prNow=IS_PHONE?Math.min(PR_CAP,1.5):PR_CAP;
renderer.setPixelRatio(prNow);
// color management, filmic tone mapping and soft shadows
renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.05;
renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFShadowMap;
const scene=new THREE.Scene();
const SKY_TOP=SKY_U.top.value,SKY_HOR=SKY_U.hor.value;   // the sun's direction is in render/surface.js
// There is one sun: a fixed point in the sky. The disc you see, the light, every shadow and the glow through the
// grass all come from this direction, so shadows always point straight away from the sun.
scene.background=SKY_HOR.clone();
scene.fog=new THREE.Fog(SKY_HOR.clone(),70,240);
// Snowy places: a clearly blue sky and haze, so white mountains stand out against it
function setAtmo(snowy){SKY_HOR.setHex(snowy?0x9cb9d6:0xd6e2e6);SKY_TOP.setHex(snowy?0x2a5fa8:0x3f7fc8);scene.fog.color.copy(SKY_HOR);scene.background.copy(SKY_HOR);if(ENV&&snowy_===snowy)return;snowy_=snowy;   // baking the sky blocks, so only when it changes
  // glossy surfaces mirror the sky: everything on a computer, on phones only the smooth parts of the board and the rider
  ENV=skyEnvironment(renderer);if(!IS_PHONE)scene.environment=ENV;else for(const m of shiny)m.envMap=ENV}
let ENV=null,snowy_=false;const shiny=new Set();
function shine(...ms){for(const m of ms){shiny.add(m);if(IS_PHONE&&ENV)m.envMap=ENV}}
const sky=createSky();scene.add(sky);   // render/sky.js
const camera=new THREE.PerspectiveCamera(62,1,0.08,260);
// the menu looks far: larger near plane there, otherwise flat surfaces fight over depth and flicker
// riding: desktops see further (fog 150-560 m) than phones (90-360 m)
function setRange(far){const ph=window.matchMedia('(pointer:coarse)').matches;scene.fog.near=far?180:(ph?90:150);scene.fog.far=far?680:(ph?360:560);camera.far=far?760:(ph?400:620);camera.near=far?2:0.08;camera.updateProjectionMatrix()}
const camRay=new THREE.Raycaster();camRay.firstHitOnly=true;
let POST=null;
// iOS can drop the WebGL context when memory runs short; the picture would then freeze. Say so and start again.
canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();const t2=document.getElementById('toast');if(t2){t2.textContent='Grafiken startar om…';t2.style.opacity=1}setTimeout(()=>location.reload(),1500)});   // post-processing, created below once the camera exists
function resize(){const w=window.innerWidth,h=window.innerHeight;renderer.setSize(w,h,false);if(POST)POST.setSize(w,h);camera.aspect=w/h;camera.updateProjectionMatrix();drawSpeedFx(w,h)}
function drawSpeedFx(w,h){const c=document.getElementById('speedfx');if(!c||!c.getContext)return;const dpr=Math.min(window.devicePixelRatio||1,1.5);if(c.width===Math.round(w*dpr)&&c.height===Math.round(h*dpr))return;c.width=Math.round(w*dpr);c.height=Math.round(h*dpr);
  const g=c.getContext('2d');const cx=c.width/2,cy=c.height*0.46,R=Math.hypot(c.width,c.height)/2;g.clearRect(0,0,c.width,c.height);
  for(let i=0;i<110;i++){const a=Math.random()*Math.PI*2,r0=R*(0.42+Math.random()*0.25),r1=R*(0.85+Math.random()*0.25),wd=(0.6+Math.random()*1.8)*dpr;
    const gr=g.createLinearGradient(cx+Math.cos(a)*r0,cy+Math.sin(a)*r0,cx+Math.cos(a)*r1,cy+Math.sin(a)*r1);gr.addColorStop(0,'rgba(255,255,255,0)');gr.addColorStop(1,'rgba(255,255,255,.75)');
    g.strokeStyle=gr;g.lineWidth=wd;g.beginPath();g.moveTo(cx+Math.cos(a)*r0,cy+Math.sin(a)*r0);g.lineTo(cx+Math.cos(a)*r1,cy+Math.sin(a)*r1);g.stroke()}}
window.addEventListener('resize',resize);resize();
scene.add(new THREE.HemisphereLight(0xc6dcf2,0x4a5a30,1.1));
const sun=new THREE.DirectionalLight(0xffe4bc,3.7);sun.castShadow=true;
// 80 x 80 m around the player: 2.6 cm per texel on a computer and 5 cm on a phone, fine enough for legs and arms
const SHADOW_PX=window.matchMedia('(pointer:coarse)').matches?[1024,1536]:[1536,3072];   // pixels at shadow level 1 and 2
{const SH=SHADOW_PX[IS_PHONE?0:1];sun.shadow.mapSize.set(SH,SH);const sc=sun.shadow.camera;sc.left=-SHADOW_R;sc.right=SHADOW_R;sc.top=SHADOW_R;sc.bottom=-SHADOW_R;sc.near=SHADOW_NEAR;sc.far=SHADOW_FAR;sun.shadow.bias=-0.0001;sun.shadow.normalBias=0.025}
scene.add(sun,sun.target);
// the shadow follows the player; move in whole texels so the edges do not shimmer
// The shadow map follows the player, but only in whole texels as seen from the sun; otherwise every shadow edge crawls.
const SUN_R=new THREE.Vector3(0,1,0).cross(SUN_DIR).normalize(),SUN_U=SUN_DIR.clone().cross(SUN_R),_sp=new THREE.Vector3();
function placeSun(x,y,z){const t=2*SHADOW_R/sun.shadow.mapSize.x,p=_sp.set(x,y,z),a=p.dot(SUN_R),b=p.dot(SUN_U);p.addScaledVector(SUN_R,Math.round(a/t)*t-a).addScaledVector(SUN_U,Math.round(b/t)*t-b);
  sun.target.position.copy(p);sun.position.copy(p).addScaledVector(SUN_DIR,180)}
placeSun(0,0,0);
// shadow quality is lowered and raised by the adaptive quality: 1 or 2, see SHADOW_PX; 0 = off
const SHADOW_MAX=2;let shadowLvl=IS_PHONE?1:SHADOW_MAX;   // phones start low and go up when there is room
function setShadowLvl(l){shadowLvl=l;sun.castShadow=l>0;if(l>0){const n=SHADOW_PX[l-1];if(sun.shadow.mapSize.x!==n){sun.shadow.mapSize.set(n,n);if(sun.shadow.map){sun.shadow.map.dispose();sun.shadow.map=null}}}}

// ---------- constants
// grass density level 0..2, lowered by the adaptive quality on slow devices
// ambient occlusion and SMAA (render/post.js): on from the start on desktops, on phones only once the frame rate has room
// never on phones and tablets: switching it on compiles new shaders (a freeze of seconds on iOS) and it is heavy for their GPUs
const POST_OK=!window.matchMedia('(pointer:coarse)').matches;
POST=createPost(renderer,scene,camera);resize();POST.set(POST_OK);let postT=0;
const GRASS_QMAX=window.matchMedia('(pointer:coarse)').matches?1:2;let grassQ=GRASS_QMAX;
function setGrassQ(q){grassQ=q;if(W&&W.grass)W.grass.build(world,q)}
const ROAD=10,HOVER=0.42,CUT_H=0.40,CS=2,OC=4,CHUNK=32;
const EDGES={
  rakblad:{name:'Rakblad',desc:'Stark boost. Stora träd kräver boost, staket håller.',tiers:{grass:9,bush:15,hedge:18,fence:1e9,small:22,big:28},bAcc:24,bTop:10},
  laser:{name:'Laser',desc:'Skär staket och tjocka träd vid lägre fart, men boosten är svag.',tiers:{grass:9,bush:14,hedge:16,fence:18,small:19.5,big:23},bAcc:11,bTop:4},
};
let TIER=EDGES.rakblad.tiers;
// speed kept after cutting through each kind (a hedge is many 1.25 m pieces, so each costs little); scaled by GT.cutLoss
const LOSS={bush:0.97,hedge:0.985,fence:0.96,small:0.94,big:0.89};
const SPD_MAX=38;

// ---------- geometries and materials
const G={
  box:new THREE.BoxGeometry(1,1,1),
  flat:new THREE.PlaneGeometry(1,1).rotateX(-Math.PI/2),
  roof:(()=>{const g=new THREE.ConeGeometry(Math.SQRT1_2,1,4);g.rotateY(Math.PI/4);g.translate(0,0.5,0);return g})(),
  trunk:new THREE.CylinderGeometry(0.18,0.26,1,6).translate(0,0.5,0),
  crown:new THREE.IcosahedronGeometry(1,0),
  bush:new THREE.IcosahedronGeometry(1,1),
  grass:new THREE.ConeGeometry(0.21,1,4,1,true).translate(0,0.5,0),
  head:new THREE.IcosahedronGeometry(0.13,0),
  stem:new THREE.CylinderGeometry(0.02,0.025,1,3).translate(0,0.5,0),
  ring:new THREE.TorusGeometry(3.1,0.26,8,28),
};
// lumpy shapes for hedges, crowns and bushes (shared vertices move together, so no gaps)
function lumpy(g,amp,seed){g=g.index?g.toNonIndexed():g;const p=g.attributes.position,m=new Map();let a=seed>>>0;const r=()=>{a=(a+0x6D2B79F5)|0;let t=Math.imul(a^(a>>>15),1|a);t=(t+Math.imul(t^(t>>>7),61|t))^t;return((t^(t>>>14))>>>0)/4294967296-0.5};
  for(let i=0;i<p.count;i++){const k=Math.round(p.getX(i)*1e3)+','+Math.round(p.getY(i)*1e3)+','+Math.round(p.getZ(i)*1e3);if(!m.has(k))m.set(k,[r()*amp,r()*amp,r()*amp]);const d=m.get(k);p.setXYZ(i,p.getX(i)+d[0],p.getY(i)+d[1],p.getZ(i)+d[2])}
  g.computeVertexNormals();return g}
G.hedge=lumpy(new THREE.BoxGeometry(1,1,1,5,3,2),0.09,7);
G.crown=lumpy(new THREE.IcosahedronGeometry(1,1),0.22,11);
G.bush=lumpy(new THREE.IcosahedronGeometry(1,1),0.2,5);
// fence: two rails and pickets with gaps (unit length, scaled per piece)
G.fenceFar=new THREE.BoxGeometry(1,0.95,0.06).translate(0,0.475,0.1);G.hedgeFar=new THREE.BoxGeometry(1,1,1);G.bushFar=lumpy(new THREE.IcosahedronGeometry(1,0),0.15,5);
G.picket=(()=>{const parts=[];for(const y of[0.3,0.72]){const r=new THREE.BoxGeometry(1,0.07,0.35);r.translate(0,y,-0.25);parts.push(r)}
  const n=11;for(let k=0;k<n;k++){const b=new THREE.BoxGeometry(0.048,0.92,0.4);b.translate((k+0.5)/n-0.5,0.46,0.1);parts.push(b);const t=new THREE.ConeGeometry(0.034,0.08,4);t.rotateY(Math.PI/4);t.scale(1,1,0.4/0.068);t.translate((k+0.5)/n-0.5,0.96,0.1);parts.push(t)}
  return mergeGeometries(parts.map(g=>g.index?g.toNonIndexed():g))})();
const L=c=>new THREE.MeshLambertMaterial({color:c});
// surfaces with a roughness map (patterned() below)
const S_=(c,o)=>new THREE.MeshStandardMaterial({color:c,...o});
const M={
  ground:S_(0x5c973c),road:S_(0x4a4e55),walk:S_(0xbab4a8,{side:THREE.DoubleSide}),lawn:S_(0x62a445,{side:THREE.DoubleSide}),meadow:S_(0x88a846,{side:THREE.DoubleSide}),
  hedge:S_(0x2c5c25,{flatShading:true}),fence:S_(0xf3f0e8),leaf:S_(0xffffff,{flatShading:true}),wallCap:S_(0x6b665f),soil:S_(0x5a3c27,{side:THREE.DoubleSide}),trunk:S_(0x6b4a2f),
  line:new THREE.MeshBasicMaterial({color:0xe9e2c6}),chimney:L(0x7b3a2a),
  white:L(0xffffff),
  grass:new THREE.MeshLambertMaterial({color:0xffffff,side:THREE.DoubleSide,vertexColors:true}),
  stem:L(0x3f7a2e),
  wall:S_(0x9c9386),forest:S_(0x4f7d36,{side:THREE.DoubleSide}),water:new THREE.MeshLambertMaterial({color:0x4f8fbf,side:THREE.DoubleSide}),
  path:S_(0xc9bfa8),bld:new THREE.MeshLambertMaterial({vertexColors:true,side:THREE.DoubleSide}),
};
// soft patterns straight in the shader: mown stripes on lawns, faint patches in grass and asphalt, joints in paving.
// Each has a roughness map and ambient occlusion baked into its texture (world/textures.js).
// The grass mask also tints the ground, so fields and mown strips read from a distance.
const GROUND_U={uGMask:{value:new THREE.DataTexture(new Uint8Array(4),1,1)},uGMaskB:{value:new THREE.Vector4(0,0,1,1)},uGDry:{value:0},uGSown:{value:[new THREE.Color(0),...PLANTS.map(p=>new THREE.Color(p.ground))]}};
const GROUND_TINT='{vec2 gu=(vHkW.xz-uGMaskB.xy)*uGMaskB.zw;vec4 gm=texture2D(uGMask,gu);float gin=step(0.0,gu.x)*step(gu.x,1.0)*step(0.0,gu.y)*step(gu.y,1.0);'+
  'float has=step(0.004,gm.r)*gin,cutL=step(gm.r,0.09);float cd=gm.g*6.2831;vec2 vd=normalize(vHkW.xz-cameraPosition.xz+1e-4);float st=dot(vd,vec2(sin(cd),cos(cd)));'+
  // the same noise as the blades (grassfield.js), so a field keeps its colour where the blades end
  'vec4 nb=texture2D(uNB,vHkW.xz/512.0);float na=texture2D(uNA,vHkW.xz/64.0).a;'+
  'vec3 meadow=mix(mix(vec3(0.14,0.27,0.07),vec3(0.18,0.32,0.06),smoothstep(0.1,0.65,nb.g)),vec3(0.18,0.28,0.07),smoothstep(0.6,0.9,nb.g))*(0.78+0.44*nb.b);meadow=mix(meadow,vec3(0.34,0.32,0.15),smoothstep(0.72,0.95,na)*0.4);vec3 lawn=mix(vec3(0.17,0.33,0.06),vec3(0.28,0.47,0.10),0.5+0.5*st);vec3 tc=mix(meadow,lawn,cutL);tc=mix(tc,vec3(0.12,0.09,0.05),gm.b);tc=mix(tc,vec3(0.42,0.35,0.16),uGDry);'+
  // sown ground takes the colour of what grows there, so meadows show from far away
  'int gs=int(texelFetch(uGMask,ivec2(clamp(gu,0.0,0.9999)*vec2(textureSize(uGMask,0))),0).a*255.0+0.5);if(gs>0&&gs<='+PLANTS.length+')tc=mix(tc,uGSown[gs],0.08+0.55*smoothstep(15.0,80.0,vHkD));'+
  'diffuseColor.rgb=mix(diffuseColor.rgb,tc*1.25,has*0.9);'+
  // ambient occlusion: little light reaches the ground between tall blades, or the edge of a mown strip (the mask rises there)
  'float close=1.0-smoothstep(25.0,90.0,vHkD);hkSp=mix(1.0,0.18,has);hkAO*=mix(1.0,mix(0.5,1.0,cutL*(1.0-0.75*smoothstep(0.05,0.09,gm.r))),has*close);diffuseColor.rgb*=mix(1.0,hkAO,0.55);}';
const PATTERNS_GLSL={
  lawn:'float s=smoothstep(-0.2,0.2,sin(vHkW.x*1.43));f=1.0+(s-0.5)*0.13*fade+0.035*sin(vHkW.x*0.19+sin(vHkW.z*0.13)*1.6)*sin(vHkW.z*0.21);',
  grass:'f=1.0+0.07*sin(vHkW.x*0.19+sin(vHkW.z*0.15)*1.7)*sin(vHkW.z*0.23+sin(vHkW.x*0.11)*1.3)+0.035*fade*sin(vHkW.x*0.9+vHkW.z*0.3)*sin(vHkW.z*0.8-vHkW.x*0.2);',
  road:'f=1.0+0.04*sin(vHkW.x*0.13+sin(vHkW.z*0.07)*2.0)*sin(vHkW.z*0.17+vHkW.x*0.05);',
  none:'',
  stone:'float row=floor(vHkW.y/0.3);float a=(vHkW.x+vHkW.z)/0.6+row*0.5;float qx=abs(fract(a)-0.5)*0.6,qy=abs(fract(vHkW.y/0.3)-0.5)*0.3;float mm=min(0.3-qx,0.15-qy);float rn=fract(sin(dot(vec2(floor(a),row),vec2(12.9898,78.233)))*43758.5453);f=mix(0.55,1.0,smoothstep(0.0,0.02,mm))*(0.86+0.18*rn);',
  walk:'vec2 q=abs(fract(vHkW.xz/1.6)-0.5);float j=1.0-smoothstep(0.455,0.49,max(q.x,q.y));f=1.0-0.09*(1.0-j)*fade;',
};
// Shader patterns plus a surface texture mapped in world space. t = {name, scale (metres per tile),
// proj: 'top' (ground, roads) or 'tri' (three-way projection for objects without useful UVs),
// over: overlay colour for the texture's mask channel (mortar, joints), amount: detail strength}.
function patterned(mat,kind,t){
  const tri=t&&t.proj==='tri';
  mat.onBeforeCompile=sh=>{
    sh.vertexShader=sh.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 vHkW;varying float vHkD;varying vec3 vHkN;varying float vHkL;')
      .replace('#include <project_vertex>','#include <project_vertex>\nvHkL=position.y;vec4 hkW=vec4(transformed,1.0);vec3 hkN=objectNormal;\n#ifdef USE_INSTANCING\nhkW=instanceMatrix*hkW;hkN=mat3(instanceMatrix)*hkN;\n#endif\nhkW=modelMatrix*hkW;vHkW=hkW.xyz;vHkD=-mvPosition.z;vHkN=normalize(mat3(modelMatrix)*hkN);');
    const leafy=!!t&&t.name==='leaves';
    let frag='#include <color_fragment>\nfloat hkAO=1.0,hkR=0.9,hkSp=1.0,hkT='+(leafy?'0.5':'0.0')+';\n#ifdef USE_COLOR_ALPHA\nhkAO*=vColor.a;diffuseColor.rgb*=mix(1.0,vColor.a,0.6);\n#endif\n'+(leafy?'hkSp=0.3;hkAO*=mix(0.5,1.0,smoothstep(-0.9,0.6,vHkL));':'')+'{float fade=clamp(1.0-vHkD/70.0,0.0,1.0);float f=1.0;'+PATTERNS_GLSL[kind]+'diffuseColor.rgb*=f;}'+(kind==='grass'||kind==='lawn'?GROUND_TINT:'');
    if(t){
      Object.assign(sh.uniforms,{tHk:{value:surface(t.name)},uHkS:{value:1/t.scale},uHkOv:{value:new THREE.Color(t.over??0x9a958c)},uHkA:{value:t.amount??1}});
      frag+=tri?'{vec3 bw=pow(abs(normalize(vHkN)),vec3(4.0));bw/=bw.x+bw.y+bw.z+1e-4;vec4 tx=texture2D(tHk,vHkW.zy*uHkS)*bw.x+texture2D(tHk,vHkW.xz*uHkS)*bw.y+texture2D(tHk,vHkW.xy*uHkS)*bw.z;'
        :'{vec4 tx=texture2D(tHk,vHkW.xz*uHkS);';
      frag+='diffuseColor.rgb*=mix(1.0,tx.r*2.0,uHkA);diffuseColor.rgb=mix(diffuseColor.rgb,uHkOv,tx.g);hkR=tx.b;hkAO*=tx.a;}';
      if(!tri)frag+='hkR=clamp(hkR+(texture2D(uNB,vHkW.xz/190.0).r-0.5)*0.3,0.38,1.0);';   // worn and damp stretches, several metres wide
    }
    sh.fragmentShader=sh.fragmentShader.replace('#include <common>','#include <common>\nvarying vec3 vHkW;varying float vHkD;varying vec3 vHkN;varying float vHkL;uniform sampler2D uNA;uniform sampler2D uNB;'+(t?'uniform sampler2D tHk;uniform float uHkS;uniform vec3 uHkOv;uniform float uHkA;':''))
      .replace('#include <color_fragment>',frag).replace('#include <roughnessmap_fragment>','#include <roughnessmap_fragment>\nroughnessFactor=hkR;').replace('#include <aomap_fragment>',AO_GLSL);
    if(leafy)sh.fragmentShader=sh.fragmentShader.replace('#include <lights_fragment_end>',SSS_GLSL);
    Object.assign(sh.uniforms,NOISE_U);
    if(kind==='grass'||kind==='lawn'){Object.assign(sh.uniforms,GROUND_U);sh.fragmentShader=sh.fragmentShader.replace('#include <common>','#include <common>\nuniform sampler2D uGMask;uniform vec4 uGMaskB;uniform float uGDry;uniform vec3 uGSown['+(PLANTS.length+1)+'];')}
  };
  mat.customProgramCacheKey=()=>'hk-'+kind+(t?'-'+t.name+(tri?'t':'p'):'');mat.needsUpdate=true;
}
const GROUND_T={name:'ground',scale:3.5,amount:0.9};
patterned(M.ground,'grass',GROUND_T);patterned(M.meadow,'grass',GROUND_T);patterned(M.forest,'grass',GROUND_T);patterned(M.lawn,'lawn',GROUND_T);
patterned(M.wall,'stone',{name:'concrete',scale:1.5,proj:'tri',amount:0.7});patterned(M.road,'road',{name:'asphalt',scale:4});
patterned(M.walk,'none',{name:'pavers',scale:2,over:0x6e6a63});patterned(M.path,'none',{name:'gravel',scale:1.6});
patterned(M.hedge,'none',{name:'leaves',scale:0.9,proj:'tri'});patterned(M.leaf,'none',{name:'leaves',scale:1.3,proj:'tri'});
patterned(M.trunk,'none',{name:'bark',scale:0.7,proj:'tri'});
M.birch=S_(0xe4e0d6);patterned(M.birch,'none',{name:'bark',scale:0.5,proj:'tri',amount:0.9});patterned(M.fence,'none',{name:'wood',scale:1.2,proj:'tri',amount:0.6});
patterned(M.soil,'none',{name:'soil',scale:1.5});patterned(M.wallCap,'none',{name:'concrete',scale:1.2,proj:'tri'});
const LEAF=[0x3f7f35,0x356f2f,0x4f8c3a,0x5a8f2e];
const SNOW_C=new THREE.Color(0xdbe2ec);
const WALL_COLS=[0x8e2b1f,0x8e2b1f,0xe2c36b,0xefebe2,0xefebe2,0xa8c2d6,0xb3ada4,0xd9cdb4,0x9c4a32],ROOF_COLS=[0x3b3e44,0x2d2f33,0x8a3526,0x5a3d30,0x4a4644],DOOR_COLS=[0x5a3a2a,0xe8e4dc,0x2e3f52,0x3d5a3a];
const FACADE=facadeMaterial();
const houseMats=[0x8e2b1f,0x8e2b1f,0xe2c36b,0xefebe2,0xa8c2d6,0xb3ada4,0x6f8f6a].map(L);
const roofMats=[0x2d2f33,0x3b3e44,0x7a3226,0x4a4644].map(L);
const FLOWER=[0xff4d6d,0xffd23f,0xb66dff,0xff8c42,0xffffff,0x4dabff];
const ringMat={
  next:new THREE.MeshBasicMaterial({color:0xff6a1a}),
  finish:new THREE.MeshBasicMaterial({color:0xffd400}),
  later:new THREE.MeshBasicMaterial({color:0xffffff,transparent:true,opacity:0.28,depthWrite:false}),
  // the ring after the active one, so you can plan your line
  after:new THREE.MeshBasicMaterial({color:0xffb27a,transparent:true,opacity:0.7,depthWrite:false}),
};

// ---------- the world
let world=null,W=null;
// ---------- seasons: snow in winter where the place is cold enough
// Winter is December-March north of the equator (June-September south), or chosen in the menu.
let season=store.get('hk-season')||'auto';
function isWinter(lat){if(season==='winter')return true;if(season==='summer')return false;const m=new Date().getMonth();return lat>=0?(m>=11||m<=2):(m>=5&&m<=8)}
// height above sea level where winter snow lies, by latitude
function winterSnowline(lat){const a=Math.abs(lat);return a>=64?-1e9:a>=60?120:a>=55?350:a>=45?900:a>=35?1500:3200}
// terrain: height grid for real places (null = flat ground)
let TER=null;
function hAt(x,z){if(!TER)return 0;const fx=clamp((x-TER.x0)/TER.s,0,TER.nx-1.001),fz=clamp((z-TER.z0)/TER.s,0,TER.nz-1.001),i=Math.floor(fx),j=Math.floor(fz),ax=fx-i,az=fz-j,h=TER.heights,n=TER.nx;
  return h[j*n+i]*(1-ax)*(1-az)+h[j*n+i+1]*ax*(1-az)+h[(j+1)*n+i]*(1-ax)*az+h[(j+1)*n+i+1]*ax*az}
function terFrom(t){if(!t||!(t.s>0)||!Array.isArray(t.h)||t.h.length!==t.nx*t.nz||t.nx<2||t.nz<2)return null;const heights=Float32Array.from(t.h,v=>v/10);
  return{s:t.s,x0:t.x0,z0:t.z0,nx:t.nx,nz:t.nz,heights,sea:isFinite(t.o)?-t.o/10+0.3:-1e9,base:isFinite(t.o)?t.o/10:0,minX:t.x0,maxX:t.x0+(t.nx-1)*t.s,minZ:t.z0,maxZ:t.z0+(t.nz-1)*t.s}}
const D=new THREE.Object3D();
const tmpC=new THREE.Color();
const falls=[],recentBurn=[];

function makeInst(geo,mat,n){const im=new THREE.InstancedMesh(geo,mat,Math.max(1,n));im.frustumCulled=false;if(!n){im.visible=false;D.position.set(0,-99,0);D.scale.set(0,0,0);D.updateMatrix();im.setMatrixAt(0,D.matrix)}return im}

// Shadow shaders are only compiled when something first casts a shadow, which would be a hitch in the middle of a ride
// (the first sown tree, the first loose piece). These empty objects cast nothing but have them compiled at the start.
{const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(new Float32Array(9),3));g.setAttribute('normal',new THREE.BufferAttribute(new Float32Array(9),3));
  const mt=new THREE.MeshBasicMaterial({colorWrite:false,depthWrite:false}),a=new THREE.InstancedMesh(g,mt,1),b=new THREE.InstancedMesh(g,mt,1),c=new THREE.Mesh(g,mt);
  b.setColorAt(0,new THREE.Color(1,1,1));for(const m of[a,b,c]){m.castShadow=true;m.frustumCulled=false;scene.add(m)}}

// ---------- geometry helpers
function pip(p,x,z){let inside=false;for(let i=0,j=p.length-2;i<p.length;j=i,i+=2){const xi=p[i],zi=p[i+1],xj=p[j],zj=p[j+1];if(((zi>z)!==(zj>z))&&(x<(xj-xi)*(z-zi)/(zj-zi)+xi))inside=!inside}return inside}
function nearestOnPoly(p,x,z){let best=1e18,bx=0,bz=0;for(let i=0,j=p.length-2;i<p.length;j=i,i+=2){const ax=p[j],az=p[j+1],ex=p[i]-ax,ez=p[i+1]-az,l2=ex*ex+ez*ez||1e-9;let t=((x-ax)*ex+(z-az)*ez)/l2;t=t<0?0:t>1?1:t;const qx=ax+ex*t,qz=az+ez*t,d=(x-qx)*(x-qx)+(z-qz)*(z-qz);if(d<best){best=d;bx=qx;bz=qz}}return[bx,bz,Math.sqrt(best)]}
function polyArea(p){let a=0;for(let i=0,j=p.length-2;i<p.length;j=i,i+=2)a+=(p[j]-p[i])*(p[j+1]+p[i+1]);return Math.abs(a/2)}
function bboxOf(p){let x0=1e9,x1=-1e9,z0=1e9,z1=-1e9;for(let i=0;i<p.length;i+=2){if(p[i]<x0)x0=p[i];if(p[i]>x1)x1=p[i];if(p[i+1]<z0)z0=p[i+1];if(p[i+1]>z1)z1=p[i+1]}return{x0,x1,z0,z1}}
function obsOverlap(o,x0,x1,z0,z1,m){
  if(o.t==='c'){const cx=Math.max(x0,Math.min(o.x,x1)),cz=Math.max(z0,Math.min(o.z,z1)),dx=o.x-cx,dz=o.z-cz,rr=o.r+m;return dx*dx+dz*dz<rr*rr}
  if(o.t==='b'||o.t==='bed'){if(!(x1>o.x0-m&&x0<o.x1+m&&z1>o.z0-m&&z0<o.z1+m))return false;if(o.poly){const R=Math.hypot(x1-x0,z1-z0)/2+m,cx=(x0+x1)/2,cz=(z0+z1)/2;return pip(o.poly,cx,cz)||nearestOnPoly(o.poly,cx,cz)[2]<R}return true}
  const R=Math.hypot(x1-x0,z1-z0)/2+m,cx=(x0+x1)/2,cz=(z0+z1)/2;
  if(o.t==='o'){const dx=cx-o.cx,dz=cz-o.cz,lx=dx*o.cs-dz*o.sn,lz=dx*o.sn+dz*o.cs;return Math.abs(lx)<o.hl+R&&Math.abs(lz)<o.hw+R}
  if(o.t==='r'||o.t==='pad')return x1>o.x0-m&&x0<o.x1+m&&z1>o.z0-m&&z0<o.z1+m;
  if(o.t==='p'){if(!(x1>o.x0-m&&x0<o.x1+m&&z1>o.z0-m&&z0<o.z1+m))return false;return pip(o.pts,cx,cz)||nearestOnPoly(o.pts,cx,cz)[2]<R}
  return false;
}
function mergeGeos(list,color){
  let n=0;const parts=[];
  for(const g0 of list){const g=g0.index?g0.toNonIndexed():g0;parts.push(g);n+=g.attributes.position.count}
  const pos=new Float32Array(n*3),col=color?new Float32Array(n*3):null;let o=0;
  parts.forEach((g,k)=>{pos.set(g.attributes.position.array,o*3);if(col){const c=list[k]._col||[1,1,1],cr=list[k]._roof;const nr=g.attributes.normal;
      for(let i=0;i<g.attributes.position.count;i++){const top=cr&&nr&&nr.array[i*3+1]>0.6;const cc=top?cr:c;col[(o+i)*3]=cc[0];col[(o+i)*3+1]=cc[1];col[(o+i)*3+2]=cc[2]}}
    o+=g.attributes.position.count;g.dispose();if(g!==list[k])list[k].dispose()});
  const out=new THREE.BufferGeometry();out.setAttribute('position',new THREE.BufferAttribute(pos,3));if(col)out.setAttribute('color',new THREE.BufferAttribute(col,3));out.computeVertexNormals();return out;
}

// ---------- shared builder for generated and real worlds
function newBuilder(key,minX,maxX,minZ,maxZ){
  if(W&&W.eco)W.eco.save();
  if(world){scene.remove(world);world.traverse(o=>{if(o.userData&&o.userData.dispose)o.userData.dispose();if(o.isInstancedMesh){if(o.dispose)o.dispose();if(o.userData.lods)o.userData.lods.forEach(g=>g.dispose());else if(o.geometry._chunk)o.geometry.dispose()}else if(o.isMesh&&o.geometry._own)o.geometry.dispose()})}
  falls.length=0;recentBurn.length=0;if(W&&W.grass)W.grass.dispose();
  world=new THREE.Group();scene.add(world);
  const rnd=rngFrom(hashStr(key));
  const B={key,rnd,minX,maxX,minZ,maxZ,R:(a,b)=>a+(b-a)*rnd(),pick:a=>a[Math.floor(rnd()*a.length)],
    obs:[],beds:[],regions:[],flowers:[],trees:[],bushes:[],hedges:[],fences:[],batches:new Map(),mapRects:[],mapLines:[],houses:[],streets:[],addrs:[]};
  const ox=minX-40,oz=minZ-40,onx=Math.ceil((maxX-minX+80)/OC)+1,onz=Math.ceil((maxZ-minZ+80)/OC)+1;
  Object.assign(B,{ox,oz,onx,onz,ogrid:Array.from({length:onx*onz},()=>[])});
  const ci=x=>clamp(Math.floor((x-ox)/OC),0,onx-1),cj=z=>clamp(Math.floor((z-oz)/OC),0,onz-1);
  B.addObs=o=>{let x0,x1,z0,z1;if(o.t==='c'){x0=o.x-o.r;x1=o.x+o.r;z0=o.z-o.r;z1=o.z+o.r;Object.assign(o,{x0,x1,z0,z1})}else{x0=o.x0;x1=o.x1;z0=o.z0;z1=o.z1}
    for(let j=cj(z0);j<=cj(z1);j++)for(let i=ci(x0);i<=ci(x1);i++)B.ogrid[j*onx+i].push(o);if(o.t!=='bed')B.obs.push(o)};
  B.rectFree=(x0,x1,z0,z1,m)=>{
    for(let j=cj(z0-m);j<=cj(z1+m);j++)for(let i=ci(x0-m);i<=ci(x1+m);i++)for(const o of B.ogrid[j*onx+i])if(obsOverlap(o,x0,x1,z0,z1,m))return false;
    return true};
  // something solid you cannot cut through here (houses, walls, boxes): for wilderness routes
  B.solidAt=(x,z,m=2)=>{for(let j=cj(z-m);j<=cj(z+m);j++)for(let i=ci(x-m);i<=ci(x+m);i++)for(const o of B.ogrid[j*onx+i]||[])if((o.t==='p'||o.t==='b'||(o.t==='o'&&!o.kind))&&obsOverlap(o,x-m,x+m,z-m,z+m,0))return true;return false};
  B.inst=(geom,mat,x,y,z,sx,sy,sz,ry=0)=>{const k=geom.uuid+'|'+mat.uuid;let b=B.batches.get(k);if(!b){b={geom,mat,list:[]};B.batches.set(k,b)}b.list.push([x,y+hAt(x,z),z,sx,sy,sz,ry]);
    if(geom===G.flat&&(mat===M.road||mat===M.walk))B.mapRects.push({x,z,sx,sz,c:mat===M.road?'r':'p'})};
  // house: footprint p, bottom base, wall height wallH; o: {gable, wall, roof, door}
  // house styles follow the climate: Swedish wooden houses by default, flat-roofed earth-coloured houses in deserts, light render in the tropics
  B.house=(p,base,wallH,o)=>{const z=B.zone,style=z==='dry'?(B.rnd()<0.6?{gable:false,wall:B.pick([0xf4f2ec,0xf4f2ec,0xefe6d2,0xe9dcc0]),roof:0xdedad2}:{wall:B.pick([0xf1ebdd,0xe7d3ae,0xd9b98a]),roof:0xb5563a}):z==='desert'?{gable:false,wall:B.pick([0xc89f6a,0xd2b07a,0xbf8f5a,0xe0c9a0,0xb7865a]),roof:0x9c7a55}:z==='tropic'?{wall:B.pick([0xf2efe6,0xe9d9b0,0xa9cfc0,0xf0c9a8,0xd8e4ef]),roof:B.pick([0x8a8f96,0x9b4a32,0x6d7277])}:{wall:B.pick(WALL_COLS),roof:B.pick(ROOF_COLS)};
    const H=Object.assign({p,base,wallH,gable:true,door:B.pick(DOOR_COLS)},style,o||{});if(B.snowAt(p[0],p[1]))H.roof=0xe8ecef;B.houses.push(H)};
  B.flat=(x0,x1,z0,z1,y,mat)=>B.inst(G.flat,mat,(x0+x1)/2,y,(z0+z1)/2,x1-x0,1,z1-z0);
  B.box=(x0,x1,z0,z1,y0,h,mat,col=true)=>{B.inst(G.box,mat,(x0+x1)/2,y0+h/2,(z0+z1)/2,x1-x0,h,z1-z0);if(col)B.addObs({t:'b',x0,x1,z0,z1,h:y0+h})};
  // climate for tree species and the tree line; real places override these
  B.zone='north';B.treeline=1e9;B.absH=()=>0;B.snowline=1e9;B.snowAt=(x,z)=>B.absH(x,z)>B.snowline;
  // where: 'forest' | 'garden' | 'street' | 'open'; leaf: 'needle' | 'broad' | undefined
  B.tree=(x,z,s,fixed,where='open',leaf)=>{
    const ah=B.absH(x,z);if(!fixed&&ah>B.treeline)return;if(TER&&hAt(x,z)<TER.sea)return;
    const alpine=Math.max(0,Math.min(1,(ah-(B.treeline-250))/250));if(alpine>0.3)s*=1-alpine*0.4;
    if(fixed){B.inst(G.trunk,M.trunk,x,0,z,s,2.2*s,s);B.inst(G.crown,houseMats[6],x,3.7*s,z,2*s,2.3*s,2*s,rnd()*6);return}
    let sp=pickSpecies(B.zone,where,leaf,alpine,rnd,B.americas);if(B.bare&&(sp===0||sp===3))sp=sp===0?6:7;const spec=SPECIES[sp];
    let c=B.pick(spec.cols);if(B.snowAt(x,z))c=tmpC.setHex(c).lerp(SNOW_C,sp===5?0.15:sp>=6?0.3:0.5).getHex();
    const t={x,z,y:hAt(x,z),s,sp,ry:rnd()*6.28,c,alive:true,i:B.trees.length};B.trees.push(t);
    B.addObs({t:'c',x,z,r:0.45*s,h:99,kind:s<1.02?'small':'big',ref:t});
  };
  B.bush=(x,z)=>{const r=B.R(0.7,1.25);const b={x,z,y:hAt(x,z),r,ry:rnd()*6.28,alive:true,i:B.bushes.length};B.bushes.push(b);B.addObs({t:'c',x,z,r:r*0.9,h:r*1.35,kind:'bush',ref:b})};
  B.bed=(x0,x1,z0,z1,poly)=>{
    const b={t:'bed',x0,x1,z0,z1,fl:[],poly:poly||null};B.beds.push(b);B.addObs(b);
    if(!poly)B.inst(G.box,M.soil,(x0+x1)/2,0.06,(z0+z1)/2,x1-x0,0.12,z1-z0);
    const mix=rnd()<0.4,c0=B.pick(FLOWER);
    for(let x=x0+0.22;x<x1-0.1;x+=0.4)for(let z=z0+0.22;z<z1-0.1;z+=0.4){
      const fx=x+B.R(-0.08,0.08),fz=z+B.R(-0.08,0.08);if(poly&&!pip(poly,fx,fz))continue;if(B.flowers.length>6000)return;
      b.fl.push(B.flowers.length);B.flowers.push({x:fx,z:fz,y:hAt(fx,fz),h:B.R(0.5,0.74),c:mix?B.pick(FLOWER):c0,alive:true});
    }
  };
  // hedge/fence/wall along a stretch in any direction, split into pieces that can be cut
  B.line=(kind,ax,az,bx,bz,h)=>{
    const L=Math.hypot(bx-ax,bz-az);if(L<0.3)return;
    const ux=(bx-ax)/L,uz=(bz-az)/L,ry=Math.atan2(-uz,ux),cs=Math.cos(ry),sn=Math.sin(ry);
    const hedge=kind==='hedge',wallK=kind==='wall',hh=h||(hedge?B.R(1.1,1.3):wallK?1.3:1.0),th=hedge?0.9:wallK?(hh>3?2.4:0.35):0.14;   // city walls are thick
    const piece=hedge?1.25:wallK?L:2,n=Math.max(1,Math.round(L/piece)),st=L/n;
    for(let k=0;k<n;k++){
      const a0=k*st+(kind==='fence'?0.04:0),a1=(k+1)*st-(kind==='fence'?0.04:0),len=a1-a0,cx=ax+ux*(a0+a1)/2,cz=az+uz*(a0+a1)/2;
      const ex=Math.abs(ux)*len/2+Math.abs(uz)*th/2,ez=Math.abs(uz)*len/2+Math.abs(ux)*th/2;
      if(wallK){B.inst(G.box,M.wall,cx,hh/2,cz,len,hh,th,ry);B.inst(G.box,M.wallCap,cx,hh+0.05,cz,len+0.02,0.1,th+0.1,ry);B.addObs({t:'o',cx,cz,hl:len/2,hw:th/2,cs,sn,h:hh,x0:cx-ex,x1:cx+ex,z0:cz-ez,z1:cz+ez});continue}
      const rec={cx,cz,y:hAt(cx,cz),len,th,ry,h:hh,alive:true};const arr=hedge?B.hedges:B.fences;rec.i=arr.length;arr.push(rec);
      B.addObs({t:'o',cx,cz,hl:len/2+(hedge?0:0.04),hw:th/2,cs,sn,h:hh,kind,ref:rec,x0:cx-ex-0.05,x1:cx+ex+0.05,z0:cz-ez-0.05,z1:cz+ez+0.05});
      if(!hedge){const px=ax+ux*k*st,pz=az+uz*k*st;B.inst(G.box,M.fence,px,0.6,pz,0.16,1.2*hh/1.0,0.16,ry)}
    }
  };
  return B;
}

// The map edge: a shimmering curtain that follows the ground and shows up as you get close
const EDGE_U={uT:{value:0},uP:{value:new THREE.Vector3()}};
const EDGE_MAT=new THREE.ShaderMaterial({uniforms:EDGE_U,transparent:true,depthWrite:false,side:THREE.DoubleSide,blending:THREE.AdditiveBlending,fog:false,
  vertexShader:'attribute float aV;varying float vV;varying vec3 vW;void main(){vV=aV;vec4 w=modelMatrix*vec4(position,1.0);vW=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}',
  fragmentShader:'uniform float uT;uniform vec3 uP;varying float vV;varying vec3 vW;void main(){float near=1.0-smoothstep(10.0,60.0,distance(vW.xz,uP.xz));'+
    'float band=0.55+0.45*sin((vW.x+vW.z)*0.35+vV*9.0-uT*3.0);float grid=smoothstep(0.92,1.0,abs(sin(vV*28.0-uT*1.5)));'+
    'float a=(0.12+0.5*grid+0.25*band)*(1.0-vV)*near*smoothstep(0.0,0.08,vV+0.02);gl_FragColor=vec4(vec3(0.35,0.85,1.0)*a,a);}'});
function edgeCurtain(minX,maxX,minZ,maxZ){
  const pos=[],av=[],idx=[],H=11,st=4;const pts=[];
  const side=(ax,az,bx,bz)=>{const L=Math.hypot(bx-ax,bz-az),n=Math.max(1,Math.round(L/st));for(let i=0;i<n;i++)pts.push([ax+(bx-ax)*i/n,az+(bz-az)*i/n])};
  side(minX,minZ,maxX,minZ);side(maxX,minZ,maxX,maxZ);side(maxX,maxZ,minX,maxZ);side(minX,maxZ,minX,minZ);pts.push(pts[0]);
  pts.forEach(([x,z],i)=>{const y=hAt(x,z);pos.push(x,y-1,z,x,y+H,z);av.push(0,1);if(i){const a=(i-1)*2;idx.push(a,a+1,a+2,a+1,a+3,a+2)}});
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));g.setAttribute('aV',new THREE.Float32BufferAttribute(av,1));g.setIndex(idx);g._own=true;
  const m=new THREE.Mesh(g,EDGE_MAT);m.frustumCulled=false;m.renderOrder=5;return m}
// Building a world takes a few hundred ms (seconds on a phone). It is split into stages that give the
// browser a moment in between, so the page never locks up; the frame loop pauses while it runs.
let building=0;const yieldUI=()=>new Promise(r=>setTimeout(r,0));
async function whileBuilding(fn){building++;const t2=document.getElementById('toast');const show=setTimeout(()=>{if(t2&&building){t2.textContent='Bygger kartan…';t2.style.opacity=1}},250);
  try{return await fn()}finally{building--;clearTimeout(show);if(t2&&!building&&t2.textContent==='Bygger kartan…')t2.style.opacity=0}}   // the picture pauses while building: say so, so it does not look frozen
// build profiling (dev): BT(label) adds the time since the previous mark to window.__bt[label]
function BT(label){if(!import.meta.env.DEV)return;const t=performance.now(),bt=window.__bt||(window.__bt={_t:t});bt[label]=(bt[label]||0)+Math.round(t-bt._t);bt._t=t}
async function finishWorld(B,route,start,extra){
  const{minX,maxX,minZ,maxZ,rnd,R,obs,beds,flowers,trees,bushes,hedges,fences,regions}=B;
  world.add(edgeCurtain(minX,maxX,minZ,maxZ));
  for(const b of B.batches.values()){
    const im=new THREE.InstancedMesh(b.geom,b.mat,b.list.length);
    b.list.forEach((p,i)=>{D.position.set(p[0],p[1],p[2]);D.rotation.set(0,p[6],0);D.scale.set(p[3],p[4],p[5]);D.updateMatrix();im.setMatrixAt(i,D.matrix)});
    im.frustumCulled=false;im.castShadow=b.geom!==G.flat;im.receiveShadow=true;world.add(im);
  }
  BT("finish:batches");await yieldUI();
  if(B.houses.length){
    const roadNear=(x,z)=>{let bd=1e18,bx=0,bz=0;
      for(const l of B.mapLines){if(l.c!=='r')continue;const p=l.p;for(let i=0;i+3<p.length;i+=2){const ax=p[i],az=p[i+1],ex=p[i+2]-ax,ez=p[i+3]-az,l2=ex*ex+ez*ez||1e-9;let t=((x-ax)*ex+(z-az)*ez)/l2;t=t<0?0:t>1?1:t;const qx=ax+ex*t,qz=az+ez*t,d=(x-qx)**2+(z-qz)**2;if(d<bd){bd=d;bx=qx;bz=qz}}}
      for(const r of B.mapRects){if(r.c!=='r')continue;const qx=clamp(x,r.x-r.sx/2,r.x+r.sx/2),qz=clamp(z,r.z-r.sz/2,r.z+r.sz/2),d=(x-qx)**2+(z-qz)**2;if(d<bd){bd=d;bx=qx;bz=qz}}
      return bd<1e17?[bx,bz]:null};
    var plates=[];
    const hm=new THREE.Mesh(buildHouses(B.houses,{hAt,roadNear,rnd:B.rnd,plates}),FACADE);hm.geometry._own=true;hm.geometry.computeBoundsTree();hm.raycast=acceleratedRaycast;B.houseMesh=hm;hm.castShadow=true;hm.receiveShadow=true;world.add(hm);
  }
  // street name signs and house numbers
  {const lab=buildLabels(B.streets,typeof plates!=='undefined'?plates:[],{hAt,lift:TER?0.12:0.045});if(lab)world.add(lab)}
  // grass: a height mask over the whole world; the blades are drawn on the GPU around the camera
  BT("finish:houses");await yieldUI();
  const gf=new GrassField({minX,maxX,minZ,maxZ},TER,rnd);
  for(const r of regions)gf.grow(r,pip);
  for(const o of[...obs,...beds])gf.clear(o.x0-0.5,o.x1+0.5,o.z0-0.5,o.z1+0.5,(x,z)=>obsOverlap(o,x-0.25,x+0.25,z-0.25,z+0.25,0.1));
  // whole-field passes only when they can change anything (each one tests every grass cell)
  let tLo=0,tHi=0;if(TER){tLo=1e9;tHi=-1e9;for(const v of TER.heights){if(v<tLo)tLo=v;if(v>tHi)tHi=v}}
  if(B.snowline<1e8&&(TER?TER.base+tHi:0)>B.snowline)gf.clear(minX,maxX,minZ,maxZ,(x,z)=>B.snowAt(x,z));
  if(TER&&TER.sea>tLo)gf.clear(minX,maxX,minZ,maxZ,(x,z)=>hAt(x,z)<TER.sea);
  gf.snapshot();
  const w=Object.assign({houseMesh:B.houseMesh||null,seed:B.key,obs,beds,flowers,trees,bushes,hedges,fences,minX,maxX,minZ,maxZ,
    ogrid:B.ogrid,ox:B.ox,oz:B.oz,onx:B.onx,onz:B.onz,grass:gf,n:gf.cells,totalArea:gf.cells*GCELL*GCELL},extra||{});
  W=w;resetCounters();setAtmo(B.snowline<1e8&&!!TER&&TER.base+terRelief()+Math.min(...TER.heights)>B.snowline);
  gf.uniforms.uDry.value=GROUND_U.uGDry.value=B.zone==='dry'?0.75:B.zone==='desert'?0.5:0;
  gf.build(world,grassQ);
  GROUND_U.uGMask.value=gf.tex;GROUND_U.uGMaskB.value.copy(gf.uniforms.uMaskB.value);
  // one trunk and one crown mesh per tree species
  BT("finish:grass");await yieldUI();
  w.spMesh=SPECIES.map((sp,k)=>{const list=trees.filter(t=>t.sp===k);list.forEach((t,j)=>t.li=j);
    const tr=makeInst(sp.trunk,sp.birch?M.birch:M.trunk,list.length),cr=makeInst(sp.crown,M.leaf,list.length);tr.castShadow=cr.castShadow=tr.receiveShadow=cr.receiveShadow=true;world.add(tr,cr);return{tr,cr}});
  w.bushMesh=makeInst(G.bush,M.leaf,bushes.length);w.hedgeMesh=makeInst(G.hedge,M.hedge,hedges.length);w.fenceMesh=makeInst(G.picket,M.fence,fences.length);
  for(const m of[w.bushMesh,w.hedgeMesh,w.fenceMesh]){m.castShadow=true;m.receiveShadow=true}
  trees.forEach((t,i)=>{setTree(i);tmpC.setHex(t.c);w.spMesh[t.sp].cr.setColorAt(t.li,tmpC)});
  bushes.forEach((b,i)=>{setBush(i);tmpC.setHSL(0.27+R(-0.03,0.03),0.45,0.33+R(-0.04,0.05));w.bushMesh.setColorAt(i,tmpC)});
  hedges.forEach((h,i)=>setHedge(i));fences.forEach((f,i)=>setFence(i));
  world.add(w.bushMesh,w.hedgeMesh,w.fenceMesh);
  // level of detail: full shape and shadows only near the player, simple shapes further out
  lodReset();w.lods=[...w.spMesh.flatMap((q,k)=>[lodPair(q.tr,SPECIES[k].farTrunk),lodPair(q.cr,SPECIES[k].farCrown)]),lodPair(w.bushMesh,G.bushFar),lodPair(w.hedgeMesh,G.hedgeFar),lodPair(w.fenceMesh,G.fenceFar)];
  w.heads=makeInst(G.head,M.white,flowers.length);w.stems=makeInst(G.stem,M.stem,flowers.length);
  flowers.forEach((f,i)=>{setFlower(i);tmpC.setHex(f.c);w.heads.setColorAt(i,tmpC)});
  world.add(w.heads,w.stems);
  route[route.length-1].finish=true;
  w.genRoute=route;w.genStart=start;w.rings=[];setRoute(route,start);w.routeLen=routeLength(route,start);
  w.heightAt=hAt;w.terrain=TER;w.snowAt=B.snowline<1e8?B.snowAt:null;w.mapStreets=B.streets;w.mapRects=B.mapRects;w.mapLines=B.mapLines;w.mapAreas=extra&&extra.mapAreas||[];
  BT("finish:instances+lod");await yieldUI();
  Phys.buildPhysics(w,TER);
  BT("finish:physics");await yieldUI();
  // compile the new shaders in the background (KHR_parallel_shader_compile) instead of on the first frame
  try{if(renderer.compileAsync)await renderer.compileAsync(scene,camera)}catch(e){}
  BT("finish:shaders");
  setMapWorld(w);
  return w;
}

// ---------- playground: grass and ramps
const rampMat=new THREE.MeshStandardMaterial({vertexColors:true,side:THREE.DoubleSide});patterned(rampMat,'none',{name:'concrete',scale:2.5,proj:'tri'});
// ramp from a profile [[x,y],...] along the travel direction ang, width W, centered at (cx,cz)
function addRamp(B,cx,cz,ang,prof,W){
  const L=prof[prof.length-1][0],dx=Math.sin(ang),dz=Math.cos(ang),rx=dz,rz=-dx;
  const P=(x,y,sd)=>[cx+dx*(x-L/2)+rx*sd*W/2,y,cz+dz*(x-L/2)+rz*sd*W/2];
  const pos=[],col=[],top=new THREE.Color(0xd2cdc3),side=new THREE.Color(0x9a9387),lip=new THREE.Color(0xf08a2c);
  const quad=(a,b,c,d,cc)=>{for(const v of[a,b,c,a,c,d]){pos.push(...v);col.push(cc.r,cc.g,cc.b)}};
  let maxH=0;
  for(let i=0;i<prof.length-1;i++){const[x0,y0]=prof[i],[x1,y1]=prof[i+1];maxH=Math.max(maxH,y1);
    const isLip=i===prof.length-2&&y1>0.3;
    quad(P(x0,y0,-1),P(x1,y1,-1),P(x1,y1,1),P(x0,y0,1),isLip?lip:top);
    for(const sd of[-1,1])quad(P(x0,0,sd),P(x0,y0,sd),P(x1,y1,sd),P(x1,0,sd),side)}
  const[xe,ye]=prof[prof.length-1];if(ye>0.01)quad(P(xe,0,-1),P(xe,ye,-1),P(xe,ye,1),P(xe,0,1),side);
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));g.setAttribute('color',new THREE.Float32BufferAttribute(col,3));g.computeVertexNormals();g._own=true;
  const m=new THREE.Mesh(g,rampMat);m.castShadow=true;m.receiveShadow=true;world.add(m);
  const c4=[P(0,0,-1),P(L,0,-1),P(L,0,1),P(0,0,1)],pts=c4.flatMap(v=>[v[0],v[2]]),bb=bboxOf(pts);
  B.addObs({t:'r',pts,verts:pos,h:maxH,x0:bb.x0,x1:bb.x1,z0:bb.z0,z1:bb.z1});
}
// All playground ramps are two-way: rideable from both ends.
const RAMP={
  hill:(L,H,n=18)=>{const p=[];for(let i=0;i<=n;i++){const t=i/n;p.push([t*L,H*0.5*(1-Math.cos(t*Math.PI*2))])}return p},
  spine:(up,top,H)=>{const p=[[0,0]];for(let i=1;i<=8;i++){const t=i/8;p.push([t*up,H*Math.sin(t*Math.PI/2)])}p.push([up+top,H]);for(let i=7;i>=0;i--){const t=i/8;p.push([up+top+(1-t)*up,H*Math.sin(t*Math.PI/2)])}return p},
  table:(up,top,down,H)=>[[0,0],[up,H],[up+top,H],[up+top+down,0]],
  waves:(L,H,k)=>{const p=[],n=k*12;for(let i=0;i<=n;i++){const t=i/n;p.push([t*L,H*0.5*(1-Math.cos(t*k*Math.PI*2))])}return p},
};
async function buildPlayground(){
  TER=null;
  const minX=-450,maxX=450,minZ=-450,maxZ=450;
  const B=newBuilder('lekplats',minX,maxX,minZ,maxZ);const{R,rnd}=B;
  B.flat(minX-160,maxX+160,minZ-160,maxZ+160,0,M.lawn);
  // the ramps lie along a big ring (radius 160 m) and point forward along the lap
  const list=[
    ['hill',[6,0.6],5],['hill',[10,1.3],6],['waves',[30,1.1,3],10],['spine',[6,1,2.2],7],['table',[6,6,6,1.5],8],
    ['spine',[12,2,4.5],9],['table',[14,10,14,4.5],11],['hill',[16,2.4],8],['hill',[44,9],14],['waves',[48,2.2,3],12],['hill',[5,0.5],4],['table',[9,8,9,2.6],9],
  ];
  const route=[];const RAD=160;
  list.forEach(([kind,args,W],k)=>{const a=k/list.length*Math.PI*2,cx=Math.cos(a)*RAD,cz=Math.sin(a)*RAD,ang=Math.atan2(-Math.sin(a),Math.cos(a));
    addRamp(B,cx,cz,ang,RAMP[kind](...args),W);
    const a2=a+Math.PI/list.length;route.push({x:Math.cos(a2)*RAD,z:Math.sin(a2)*RAD})});
  // a few loose ramps inside the field, facing different ways
  for(let k=0;k<10;k++){const x=R(-110,110),z=R(-110,110);if(!B.rectFree(x-12,x+12,z-12,z+12,4))continue;const big=rnd()<0.4;
    addRamp(B,x,z,R(0,6.28),big?(rnd()<0.5?RAMP.hill(R(14,26),R(2,4.5)):RAMP.spine(R(7,11),R(0.5,2),R(2,4))):RAMP.hill(R(5,9),R(0.5,1.3)),big?8:5)}
  // dense tall grass everywhere (about 250 000 clumps), in bands of slightly different hue
  const gs=Math.sqrt((maxX-minX)*(maxZ-minZ)/250000);
  for(let k=0;k<6;k++){const z0=minZ+k*(maxZ-minZ)/6,z1=minZ+(k+1)*(maxZ-minZ)/6;B.regions.push({x0:minX,x1:maxX,z0,z1,s:gs,h0:0.7,h1:1.45,hue:0.19+0.015*(k%3)})}
  const start={x:RAD,z:-25};
  // a mown concrete start pad, so the first pushes are not into tall grass
  B.flat(start.x-9,start.x+9,start.z-12,start.z+12,0.02,M.walk);B.addObs({t:'pad',x0:start.x-9,x1:start.x+9,z0:start.z-12,z1:start.z+12,h:0});
  return finishWorld(B,route,start,{label:'Lekplats'});
}

// ---------- the grass field: rolling hills with nothing but grass, to bring to life (docs/biodiversity.md)
async function buildMeadow(){
  // every landscape has its own hills and lake, from a seed that stays with it until the player starts over
  const hills=makeHills(+(store.get('hk-falt-seed')||1),360);
  const half=360,pad=170,s=6,n=Math.ceil((half+pad)*2/s)+1,x0=-(half+pad),heights=new Float32Array(n*n);
  for(let j=0;j<n;j++)for(let i=0;i<n;i++)heights[j*n+i]=hills.h(x0+i*s,x0+j*s);
  const lake=hills.lake;TER={s,x0,z0:x0,nx:n,nz:n,heights,lake,bed:hills.bed,sea:lake.y+0.05,base:0,minX:x0,maxX:x0+(n-1)*s,minZ:x0,maxZ:x0+(n-1)*s};
  const B=newBuilder('falt',-half,half,-half,half);
  world.add(terrainMesh([],-half,half,-half,half));
  B.regions.push({x0:-half,x1:half,z0:-half,z1:half,h0:0.75,h1:1.3});
  const w=await finishWorld(B,[{x:0,z:120}],{x:0,z:0,h:0},{label:'Gräsfältet'});
  // a mown spot to start on: room to get going, and the first place to sow
  const g=w.grass;for(let j=-16;j<=60;j++)for(let i=-14;i<=14;i++){const k=g.idx(i*GCELL,j*GCELL);if(Math.abs(i)<9+3*Math.sin(j*0.2))g.data[k*4]=11}
  g.tex.clearUpdateRanges();g.tex.needsUpdate=true;
  w.eco=new Eco({parent:world,b:w,grass:g,hAt,mats:{leaf:M.leaf,trunk:M.trunk,birch:M.birch},phone:IS_PHONE,store,addTree:ecoTree,on:ecoEvent,paint:mapPaint});
  w.eco.load();g.softEdges(0.62);
  const wet=[];for(let x=-half-150;x<half+150;x+=30)for(let z=-half-150;z<half+150;z+=30)if([[0,0],[10,0],[-10,0],[0,10],[0,-10]].some(([a,b])=>hills.bed(x+a,z+b)<lake.y))wet.push(new THREE.Vector3(x,lake.y,z));
  w.water=new Water(lake.y,wet,2*(half+pad),IS_PHONE?0:0.5,TER);world.add(w.water.mesh);
  try{if(renderer.compileAsync)await renderer.compileAsync(scene,camera)}catch(e){}
  return w;
}
// a sown tree has grown up: from now on it is as solid, and as possible to fell, as any other tree
function ecoTree(q,def){
  const w=W,o={t:'c',x:q.x,z:q.z,r:0.45*Math.min(1.1,q.s),h:99,kind:q.s<1.02?'small':'big',ref:{alive:true,eco:q,def,x:q.x,z:q.z,s:q.s,sp:def.sp,ry:q.ry,c:q.col}};
  o.x0=o.x-o.r;o.x1=o.x+o.r;o.z0=o.z-o.r;o.z1=o.z+o.r;
  const i0=Math.floor((o.x0-w.ox)/OC),i1=Math.floor((o.x1-w.ox)/OC),j0=Math.floor((o.z0-w.oz)/OC),j1=Math.floor((o.z1-w.oz)/OC);
  for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++)w.ogrid[j*w.onx+i].push(o);
  Phys.insertObstacle(o);
}
let ecoTold=false;
function ecoEvent(type,d){
  if(type==='unlock'){const p=PLANTS[d];toast('Ny frökapsel: '+p.name,true);capNew=d;sfx('ring_seg',0.8,1);P.boost=1;addFlow(0.3)}
  else if(type==='plot'){
    for(let k=0;k<Math.min(3,d.n);k++)life.butterfly(d.x+(Math.random()-0.5)*3,hAt(d.x,d.z)+0.7,d.z+(Math.random()-0.5)*3,(Math.random()-0.5)*3,(Math.random()-0.5)*3);
    if(d.n===3&&!ecoTold){ecoTold=true;toast('Tre arter tillsammans: nu sprider de sig själva',true)}else sfx('ring',0.35,1.2)}
}
// with sowing on, seeds fall behind the board onto the ground it has just mown (or mown before)
let sowOk=0;
function spray(dt,sp,fx,fz,agl){
  // spray from the lake
  if(TER&&TER.lake&&agl<1.2&&sp>3&&hAt(P.x,P.z)<TER.sea){const n=Math.min(5,Math.round(sp*dt*9+Math.random()*0.6));for(let q=0;q<n;q++){const s=Math.random()<0.5?-1:1,o=curShape.hw*(0.6+Math.random()*0.5)*s,v=0.75+Math.random()*0.25;spawn(P.x-fx*Math.random()*1.2+fz*o,0.06,P.z-fz*Math.random()*1.2-fx*o,P.vx*0.45+fz*s*(1+Math.random()*sp*0.13),1+Math.random()*sp*0.13,P.vz*0.45-fx*s*(1+Math.random()*sp*0.13),v*2.3,v*2.5,v*2.6)}}if(agl>1.4||sp<1.5||mount.R<1)return;
}
function sowing(dt,sp,fx,fz,agl){
  sowOk=Math.max(0,sowOk-dt);
  const e=W.eco,n=e.sowAt(P.x-fx*0.9,P.z-fz*0.9,fx,fz,sp*dt,curShape.hw);
  if(n<=0)return;sowOk=0.5;
  tmpC.set(PLANTS[e.sel].col);for(let q=0;q<Math.min(6,2*n);q++)spawn(P.x-fx*1.1+(Math.random()-0.5),0.35+agl*0.3,P.z-fz*1.1+(Math.random()-0.5),P.vx*0.35+(Math.random()-0.5)*4,1+Math.random()*1.6,P.vz*0.35+(Math.random()-0.5)*4,tmpC.r,tmpC.g,tmpC.b);
  addFlow(n*0.004);P.boost=Math.min(1,P.boost+0.006*n);
}
// Seed capsules: nothing to choose while riding. Stop (the rider takes the board in the hand), load a new
// capsule into the board, and only then the choice comes up. The board always mows; E or the button turns
// sowing behind it on and off.
const CAP_IN=0.45;                                   // seconds for a capsule to click into place
let capOpen=false,capPick=0,capNew=-1,capT=1,capBtnV='',capStop=0;   // capStop: seconds left of braking on its own, to load a capsule
const canLoad=()=>!!(W&&W.eco)&&state==='free'&&!bail&&mount.state==='hold'&&Math.hypot(P.vx,P.vz)<0.8;
const capBusy=()=>capOpen||capT<1;
function setSow(on){W.eco.sow=on;sfx('ui',0.5,on?1.15:0.9);toast(on?'Sådd på: '+PLANTS[W.eco.sel].name.toLowerCase():'Sådd av')}
function capAction(){
  if(!W||!W.eco||state!=='free'||bail||capT<1)return;
  if(capOpen)loadCap();else if(canLoad())openCap();else if(W.eco.sel<0){if(isTouch())capStop=6;else toast('Stanna för att ladda en frökapsel')}else setSow(!W.eco.sow);
}
function openCap(){capOpen=true;capPick=capNew>=0?capNew:Math.max(0,W.eco.sel);capNew=-1;sfx('plank',0.35,1.5);renderCap()}
function closeCap(){if(!capOpen)return;capOpen=false;$('capsules').classList.add('hidden')}
function loadCap(){W.eco.setSel(capPick);W.eco.sow=true;closeCap();capT=0;capMesh.material.color.set(PLANTS[capPick].col);capMesh.material.emissive.set(PLANTS[capPick].col);sfx('jump',0.3,1.5)}
function stepCap(d){const n=W.eco.open;capPick=(capPick+d+n)%n;sfx('ui',0.3,1.2);renderCap()}
function renderCap(){
  const e=W.eco,p=PLANTS[capPick],next=PLANTS[e.open],row=$('capRow');row.innerHTML='';
  for(let i=0;i<e.open;i++){const b=mkE('button','cap');b.style.setProperty('--c',PLANTS[i].col);b.setAttribute('aria-label',PLANTS[i].name);b.setAttribute('aria-pressed',String(i===capPick));b.onclick=()=>{if(i===capPick)loadCap();else{capPick=i;renderCap()}};row.appendChild(b)}
  $('capName').textContent=p.name;$('capInfo').textContent={flower:'Blomma eller ört',bush:'Buske',tree:'Träd'}[p.kind]+(next?'. Nästa art vid '+next.need+' poäng':'');
  $('capsules').classList.remove('hidden');
}
// the handle on the deck, between the feet: a low loop the hand closes around when the board is carried
const handle=new THREE.Group();{const m=new THREE.MeshStandardMaterial({color:0x20262b,roughness:0.7}),bar=new THREE.Mesh(new THREE.CapsuleGeometry(0.016,0.17,3,8).rotateX(Math.PI/2),m);handle.add(bar);
  for(const z of[-0.085,0.085]){const p=new THREE.Mesh(new THREE.CylinderGeometry(0.014,0.018,0.06,6).translate(0,-0.03,0),m);p.position.z=z;handle.add(p)}handle.position.y=0.11}
// the capsule goes into a slot under the board, where the seeds fall out
const capMesh=new THREE.Mesh(new THREE.CapsuleGeometry(0.075,0.2,4,10).rotateX(Math.PI/2),new THREE.MeshStandardMaterial({roughness:0.25,emissiveIntensity:0.45})),capSlot=new THREE.Group();
{const rim=new THREE.Mesh(new THREE.CapsuleGeometry(0.11,0.2,3,10).rotateX(Math.PI/2).scale(1,0.25,1),new THREE.MeshStandardMaterial({color:0x20262b,roughness:0.6}));capSlot.add(rim,capMesh);capSlot.position.y=-0.09}
const CAPCAM=[-3.1,1.3,0];   // camera while loading: right, up, forward of the rider (m)
function capFrame(dt){
  const e=W.eco;capSlot.visible=!!e;
  if(capStop>0){capStop-=dt;if(!e||state!=='free'||bail||keys.KeyW||keys.ArrowUp||(touch.id!==null&&touch.y<-0.3))capStop=0;else if(canLoad()){capStop=0;openCap()}}
  if(e){
    if(capOpen&&(!canLoad()||keys.KeyW||keys.ArrowUp||keys.Space||(touch.id!==null&&touch.y<-0.3)))closeCap();   // riding off is always possible
    if(capT<1){capT=Math.min(1,capT+dt/CAP_IN);if(capT>=1){sfx('snap',0.45,1.6);sfx('ring',0.3,1.3);cutFlash=1.2}}
    const empty=e.sel<0;capMesh.visible=!empty&&!capOpen;const k=1-capT;capMesh.position.y=-0.03-0.7*k*k;
    if(!empty&&capT>=1){capMesh.material.color.set(PLANTS[e.sel].col);capMesh.material.emissive.set(PLANTS[e.sel].col)}
  }else closeCap();
  const show=!!e&&state==='free'&&!capBusy(),v=show?(canLoad()||e.sel<0?'Välj frö':e.sow?'Sådd på':'Sådd av')+(e.sel>=0?PLANTS[e.sel].col:''):'';
  if(v!==capBtnV){capBtnV=v;const b=$('tSow');b.classList.toggle('hidden',!show);if(show){b.textContent=v.split('#')[0];b.classList.toggle('down',!canLoad()&&e.sow&&e.sel>=0);b.classList.toggle('call',e.sel<0);b.style.borderColor=e.sel>=0?PLANTS[e.sel].col:''}}
}

// ---------- generated block
async function buildWorld(seedStr){
  TER=null;
  const seedKey=(seedStr||'').trim().toLowerCase()||'mitt kvarter';
  const pre=rngFrom(hashStr(seedKey));
  const widths=(p1,p2)=>{const a=[];let tot=ROAD;while(tot<330){const r=pre(),w=r<p1?36:r<p2?80:124;a.push(w);tot+=w+ROAD}return a};
  const bwx=widths(0.4,0.8),bwz=widths(0.62,0.92);
  const lay=bw=>{const tot=bw.reduce((s,w)=>s+w+ROAD,ROAD);const roads=[];let p=-tot/2;for(const w of bw){roads.push(p);p+=ROAD+w}roads.push(p);return roads};
  const rx=lay(bwx),rz=lay(bwz);
  const minX=rx[0],maxX=rx[rx.length-1]+ROAD,minZ=rz[0],maxZ=rz[rz.length-1]+ROAD;
  const B=newBuilder(seedKey,minX,maxX,minZ,maxZ);
  const{rnd,R,pick,flat,box,inst,tree,bush,bed,regions,rectFree}=B;
  const inBandX=s=>rx.some(a=>s>a-0.5&&s<a+ROAD+0.5),inBandZ=s=>rz.some(a=>s>a-0.5&&s<a+ROAD+0.5);
  const parkCenters={};
  const wall=(axis,c,a,b,kind)=>{
    let segs=[[a,b]];
    if(b-a>7&&rnd()<0.85){const g0=R(a+1.2,b-5);segs=[[a,g0],[g0+3.8,b]]}
    const h=kind==='hedge'?R(1.1,1.3):0.95;
    for(const[s,e]of segs){if(e-s<0.4)continue;if(axis==='x')B.line(kind,s,c,e,c,h);else B.line(kind,c,s,c,e,h)}
  };
  flat(minX-140,maxX+140,minZ-140,maxZ+140,0,M.ground);
  for(const a of rx){flat(a,a+ROAD,minZ,maxZ,0.02,M.road);const c=a+ROAD/2;
    for(let s=minZ;s<maxZ-2.5;s+=5){if(inBandZ(s)||inBandZ(s+2.5))continue;flat(c-0.09,c+0.09,s,s+2.5,0.03,M.line)}}
  for(const a of rz){flat(minX,maxX,a,a+ROAD,0.022,M.road);const c=a+ROAD/2;
    for(let s=minX;s<maxX-2.5;s+=5){if(inBandX(s)||inBandX(s+2.5))continue;flat(s,s+2.5,c-0.09,c+0.09,0.031,M.line)}}
  {const NAMES=['Björkvägen','Lönnvägen','Ekvägen','Lindgatan','Rönnvägen','Hasselstigen','Almvägen','Syrenvägen','Tallvägen','Granvägen','Videvägen','Hagtornsvägen','Fläderstigen','Aspvägen','Körsbärsvägen','Äppelvägen','Plommonstigen','Vinbärsvägen','Sälgvägen','Envägen'];
    const pool=NAMES.slice();const take=()=>pool.splice(Math.floor(rnd()*pool.length),1)[0]||'Gatan';
    for(const a of rx)B.streets.push({name:take(),w:ROAD,pts:[a+ROAD/2,minZ,a+ROAD/2,maxZ]});
    for(const a of rz)B.streets.push({name:take(),w:ROAD,pts:[minX,a+ROAD/2,maxX,a+ROAD/2]})}
  const isPark={};let np=0;
  for(let i=0;i<bwx.length;i++)for(let j=0;j<bwz.length;j++){const p=(bwx[i]>40&&bwz[j]>40)||rnd()<0.26;isPark[i+','+j]=p;if(p)np++}
  for(let k=0;np<3&&k<50;k++){const key=Math.floor(rnd()*bwx.length)+','+Math.floor(rnd()*bwz.length);if(!isPark[key]){isPark[key]=true;np++}}
  for(let bi=0;bi<bwx.length;bi++)for(let bj=0;bj<bwz.length;bj++){
    const bx0=rx[bi]+ROAD,bx1=rx[bi+1],bz0=rz[bj]+ROAD,bz1=rz[bj+1];
    flat(bx0,bx1,bz0,bz1,0.012,M.walk);
    const ix0=bx0+1.6,ix1=bx1-1.6,iz0=bz0+1.6,iz1=bz1-1.6;
    if(isPark[bi+','+bj]){
      flat(ix0,ix1,iz0,iz1,0.016,M.meadow);
      const cx=(ix0+ix1)/2,cz=(iz0+iz1)/2,area=(ix1-ix0)*(iz1-iz0);
      parkCenters[bi+','+bj]={x:cx,z:cz};
      const nt=Math.round(area/170*R(0.8,1.2));
      for(let k=0,n=0;k<nt*6&&n<nt;k++){const x=R(ix0+2,ix1-2),z=R(iz0+2,iz1-2);if(Math.hypot(x-cx,z-cz)<7)continue;if(!rectFree(x,x,z,z,2.6))continue;tree(x,z,R(0.75,1.5));n++}
      const nb=Math.round(area/190*R(0.8,1.2));
      for(let k=0,n=0;k<nb*5&&n<nb;k++){const x=R(ix0+2,ix1-2),z=R(iz0+2,iz1-2);if(Math.hypot(x-cx,z-cz)<6)continue;if(!rectFree(x,x,z,z,1.8))continue;bush(x,z);n++}
      const nbd=Math.max(1,Math.round(area/2500));
      for(let n=0,k=0;n<nbd&&k<nbd*14;k++){const along=rnd()<0.5,l=R(2.6,4.6),w=along?l:1.3,d=along?1.3:l;const x=R(ix0+1.5,ix1-1.5-w),z=R(iz0+1.5,iz1-1.5-d);if(Math.hypot(x+w/2-cx,z+d/2-cz)<6)continue;if(rectFree(x,x+w,z,z+d,0.6)){bed(x,x+w,z,z+d);n++}}
      regions.push({x0:ix0,x1:ix1,z0:iz0,z1:iz1,s:area>4000?0.92:0.8,h0:0.75,h1:1.45,hue:0.2});
    }else{
      flat(ix0,ix1,iz0,iz1,0.016,M.lawn);
      const W0=ix1-ix0,D0=iz1-iz0;
      const nx=W0>=D0?Math.max(1,Math.round(W0/17)):2,nz=W0>=D0?2:Math.max(1,Math.round(D0/17));
      const plots=[];
      for(let a=0;a<nx;a++)for(let b=0;b<nz;b++)plots.push({a,b,x0:ix0+a*W0/nx,x1:ix0+(a+1)*W0/nx,z0:iz0+b*D0/nz,z1:iz0+(b+1)*D0/nz});
      for(const p of plots){
        const w=Math.min(R(7.5,10.5),p.x1-p.x0-5),d=Math.min(R(6.5,9),p.z1-p.z0-5),h=R(3.4,5.4),cx=(p.x0+p.x1)/2+R(-1,1),cz=(p.z0+p.z1)/2+R(-1,1);
        const x0=cx-w/2,x1=cx+w/2,z0=cz-d/2,z1=cz+d/2;
        B.house([x0,z0,x1,z0,x1,z1,x0,z1],0,Math.min(h,R(2.8,5.6)));B.addObs({t:'b',x0,x1,z0,z1,h:h+2.5});
      }
      const perim=()=>{const r=rnd();return r<0.55?'hedge':r<0.8?'fence':null};
      for(const p of plots){
        let k;
        if(p.a===0&&(k=perim()))wall('z',ix0+0.5,p.z0,p.z1,k);
        if(p.a===nx-1){if((k=perim()))wall('z',ix1-0.5,p.z0,p.z1,k)}else if(rnd()<0.45)wall('z',p.x1,p.z0+0.6,p.z1-0.6,rnd()<0.4?'hedge':'fence');
        if(p.b===0&&(k=perim()))wall('x',iz0+0.5,p.x0,p.x1,k);
        if(p.b===nz-1){if((k=perim()))wall('x',iz1-0.5,p.x0,p.x1,k)}else if(rnd()<0.45)wall('x',p.z1,p.x0+0.6,p.x1-0.6,rnd()<0.4?'hedge':'fence');
      }
      for(const{x0,x1,z0,z1}of plots){
        const nbd=1+(rnd()<0.5?1:0);
        for(let n=0,k=0;n<nbd&&k<16;k++){const along=rnd()<0.5,l=R(2.4,4.5),w=along?l:1.2,d=along?1.2:l;const x=R(x0+1.4,x1-1.4-w),z=R(z0+1.4,z1-1.4-d);if(rectFree(x,x+w,z,z+d,0.5)){bed(x,x+w,z,z+d);n++}}
        const nbu=Math.floor(rnd()*3);
        for(let n=0,k=0;n<nbu&&k<12;k++){const x=R(x0+1.5,x1-1.5),z=R(z0+1.5,z1-1.5);if(rectFree(x,x,z,z,1.5)){bush(x,z);n++}}
        if(rnd()<0.5)for(let k=0;k<10;k++){const x=R(x0+2,x1-2),z=R(z0+2,z1-2);if(rectFree(x,x,z,z,2.2)){tree(x,z,R(0.7,1.15));break}}
        if(rnd()<0.4)regions.push({x0:x0+0.3,x1:x1-0.3,z0:z0+0.3,z1:z1-0.3,s:0.85,h0:0.55,h1:1.15,hue:0.25});
      }
    }
  }
  for(let s=minX-10;s<=maxX+10;s+=7){tree(s+R(-1.5,1.5),minZ-14+R(-1.5,1.5),R(1,1.5),true);tree(s+R(-1.5,1.5),maxZ+14+R(-1.5,1.5),R(1,1.5),true)}
  for(let s=minZ-10;s<=maxZ+10;s+=7){tree(minX-14+R(-1.5,1.5),s+R(-1.5,1.5),R(1,1.5),true);tree(maxX+14+R(-1.5,1.5),s+R(-1.5,1.5),R(1,1.5),true)}
  // course: long straights along the streets, sometimes a diagonal shortcut through a park
  const NI=rx.length,NJ=rz.length,IC=k=>rx[k]+ROAD/2,JC=k=>rz[k]+ROAD/2;
  let gi=rnd()<0.5?0:NI-1,gj=Math.floor(rnd()*NJ);
  const start={x:IC(gi),z:JC(gj)};
  const visited=new Set([gi+','+gj]),route=[];let axis=rnd()<0.5?'x':'z';
  for(let leg=0;leg<11;leg++){
    if(leg>0&&rnd()<0.4){
      const opts=[];
      for(const di of[-1,1])for(const dj of[-1,1]){const ni=gi+di,nj=gj+dj;if(ni<0||nj<0||ni>=NI||nj>=NJ)continue;
        const pc=parkCenters[Math.min(gi,ni)+','+Math.min(gj,nj)];if(pc&&!visited.has(ni+','+nj))opts.push([ni,nj,pc])}
      if(opts.length){const[ni,nj,pc]=pick(opts);route.push({x:pc.x,z:pc.z});gi=ni;gj=nj;visited.add(gi+','+gj);route.push({x:IC(gi),z:JC(gj)});continue}
    }
    let cand=[];
    for(let tr=0;tr<2&&!cand.length;tr++){
      if(axis==='x'){for(let k=0;k<NI;k++)if(k!==gi&&!visited.has(k+','+gj))cand.push([k,gj,Math.abs(IC(k)-IC(gi))])}
      else{for(let k=0;k<NJ;k++)if(k!==gj&&!visited.has(gi+','+k))cand.push([gi,k,Math.abs(JC(k)-JC(gj))])}
      if(!cand.length)axis=axis==='x'?'z':'x';
    }
    if(!cand.length)break;
    let tot=0;for(const c of cand)tot+=Math.pow(c[2],1.4);let r=rnd()*tot,pc=cand[0];
    for(const c of cand){r-=Math.pow(c[2],1.4);if(r<=0){pc=c;break}}
    gi=pc[0];gj=pc[1];visited.add(gi+','+gj);route.push({x:IC(gi),z:JC(gj)});axis=axis==='x'?'z':'x';
  }
  numberHouses(B.houses,B.streets);
  return finishWorld(B,route,start,{label:(seedStr||'').trim()||'Mitt kvarter',osm:false});
}

// ---------- OpenStreetMap
const DRIVE={motorway:12,trunk:11,primary:11,secondary:10,tertiary:9,unclassified:8,residential:8,living_street:7,road:8,service:5,motorway_link:7,trunk_link:7,primary_link:7,secondary_link:7,tertiary_link:7};
const PATHS={footway:2.4,path:2.2,cycleway:2.6,pedestrian:5,steps:2,track:3,bridleway:2.4};
function parseOSM(txt){
  const attrs=s=>{const o={};s.replace(/([\w:]+)="([^"]*)"/g,(m,k,v)=>{o[k]=v});return o};
  const tagsOf=body=>{const t={};if(body)body.replace(/<tag\s+([^>]*?)\/?>/g,(m,a)=>{const x=attrs(a);if(x.k!=null)t[x.k]=x.v});return t};
  const nodes=new Map(),ways=new Map(),rels=[];let bounds=null;
  const bm=/<bounds\s+([^>]*?)\/?>/.exec(txt);if(bm){const a=attrs(bm[1]);bounds=[+a.minlat,+a.minlon,+a.maxlat,+a.maxlon]}
  txt.replace(/<node\s+([^>]*?)(\/>|>([\s\S]*?)<\/node>)/g,(m,a,end,body)=>{const x=attrs(a);nodes.set(x.id,{lat:+x.lat,lon:+x.lon,tags:body?tagsOf(body):null});return''});
  txt.replace(/<way\s+([^>]*?)>([\s\S]*?)<\/way>/g,(m,a,body)=>{const x=attrs(a),refs=[];body.replace(/<nd\s+ref="([^"]+)"/g,(mm,r)=>{refs.push(r);return''});ways.set(x.id,{refs,tags:tagsOf(body)});return''});
  txt.replace(/<relation\s+([^>]*?)>([\s\S]*?)<\/relation>/g,(m,a,body)=>{const mem=[];body.replace(/<member\s+([^>]*?)\/?>/g,(mm,ma)=>{mem.push(attrs(ma));return''});rels.push({mem,tags:tagsOf(body)});return''});
  return{nodes,ways,rels,bounds};
}
// sidewalks drawn along the road: 'b' both, 'l' left, 'r' right, null none or mapped separately
function sidewalkOf(t){
  const v=k=>(t[k]||'').toLowerCase(),yes=x=>x==='yes'||x==='both'||x==='left'||x==='right';
  const sw=v('sidewalk'),b=v('sidewalk:both'),l=v('sidewalk:left'),rr=v('sidewalk:right');
  if(sw==='both'||sw==='yes'||b==='yes')return'b';
  const L=sw==='left'||l==='yes',R=sw==='right'||rr==='yes';
  return L&&R?'b':L?'l':R?'r':null;
}
function classifyArea(t){
  if(t.building&&t.building!=='no')return'bld';
  const lu=t.landuse,le=t.leisure,na=t.natural;
  if(lu==='flowerbed')return'flower';
  if(na==='water'||lu==='reservoir'||lu==='basin'||t.waterway==='riverbank')return'water';
  if(na==='wood'||lu==='forest')return t.leaf_type==='needleleaved'?'wood:n':t.leaf_type==='broadleaved'?'wood:b':'wood';
  if(na==='sand'||na==='beach'||na==='dune'||na==='desert')return'sand';
  if(na==='bare_rock'||na==='scree'||na==='shingle'||na==='rock'||na==='stone')return'rock';
  if(na==='glacier')return'snow';
  if(na==='heath'||na==='fell'||na==='tundra')return'heath';
  if(na==='wetland')return'wetland';
  if(na==='scrub')return'scrub';
  if(le==='pitch'||le==='playground'||le==='golf_course'&&false)return'pitch';
  if(['grass','meadow','village_green','recreation_ground','greenfield','farmland','orchard','allotments'].includes(lu)||['park','garden','common','dog_park','nature_reserve'].includes(le)||['grassland'].includes(na))return'grass';
  if(t.amenity==='parking'||lu==='railway'||le==='track')return'paved';
  return null;
}
function osmToWorld(osm,name){
  let lat0,lon0;
  if(osm.bounds&&osm.bounds.every(isFinite)){lat0=(osm.bounds[0]+osm.bounds[2])/2;lon0=(osm.bounds[1]+osm.bounds[3])/2}
  else{let a=0,b=0,n=0;for(const nd of osm.nodes.values()){a+=nd.lat;b+=nd.lon;n++}if(!n)throw new Error('empty');lat0=a/n;lon0=b/n}
  const kx=Math.cos(lat0*Math.PI/180)*111320,kz=110540,LIM=650;
  const P=id=>{const nd=osm.nodes.get(id);if(!nd||!isFinite(nd.lat))return null;return[Math.round((nd.lon-lon0)*kx*10)/10,Math.round(-(nd.lat-lat0)*kz*10)/10]};
  let bx0=-LIM,bx1=LIM,bz0=-LIM,bz1=LIM;
  if(osm.bounds&&osm.bounds.every(isFinite)){bx0=Math.max(-LIM,(osm.bounds[1]-lon0)*kx);bx1=Math.min(LIM,(osm.bounds[3]-lon0)*kx);bz0=Math.max(-LIM,-(osm.bounds[2]-lat0)*kz);bz1=Math.min(LIM,-(osm.bounds[0]-lat0)*kz)}
  const inB=(x,z,m=40)=>x>bx0-m&&x<bx1+m&&z>bz0-m&&z<bz1+m;
  const pts=refs=>{const o=[];for(const r of refs){const p=P(r);if(p)o.push(p[0],p[1])}return o};
  const anyIn=p=>{for(let i=0;i<p.length;i+=2)if(inB(p[i],p[i+1]))return true;return false};
  const d={v:2,seaV:1,name,lat0,lon0,streets:[],addr:[],b:[Math.round(bx0),Math.round(bx1),Math.round(bz0),Math.round(bz1)],roads:[],areas:[],bld:[],hedge:[],fence:[],wall:[],trees:[],rows:[]};
  const closed=w=>w.refs.length>3&&w.refs[0]===w.refs[w.refs.length-1];
  const addArea=(kind,p,t)=>{if(p.length<6||!anyIn(p))return;if(kind==='bld'){let h=parseFloat(t.height);if(!(h>0)){const lv=parseFloat(t['building:levels']);h=lv>0?lv*3+1.5:({house:6.5,detached:6.5,residential:7,semidetached_house:6.5,terrace:7,apartments:13,commercial:9,retail:6,industrial:8,garage:3,garages:3,shed:2.6,carport:2.6,church:14,school:9}[t.building]||7)}d.bld.push([Math.round(Math.min(h,420)*10)/10,...p]);
    if(t['addr:housenumber']){let cx=0,cz=0;for(let i=0;i<p.length;i+=2){cx+=p[i];cz+=p[i+1]}d.addr.push([String(t['addr:housenumber']).slice(0,8),Math.round(cx/(p.length/2)*10)/10,Math.round(cz/(p.length/2)*10)/10])}}else{const L=Math.max(bx1-bx0,bz1-bz0);if(p.some(v=>Math.abs(v)>L))p=clipRect(p,bx0-200,bx1+200,bz0-200,bz1+200);if(p.length>=6)d.areas.push([kind,...p])}};
  for(const w of osm.ways.values()){
    const t=w.tags,p=pts(w.refs);if(p.length<4)continue;
    if(t.highway&&!t.area){const wd=DRIVE[t.highway]||PATHS[t.highway];if(wd&&anyIn(p)){
      // road class: 'r' road (+ 'b'/'l'/'r' for sidewalks on both/left/right), 's' separate sidewalk, 'p' path
      let cls=DRIVE[t.highway]?'r':'p';
      if(t.highway==='footway'&&t.footway==='sidewalk')cls='s';
      if(cls==='r'){const sw=sidewalkOf(t);if(sw)cls+=sw}
      d.roads.push([cls,+(t.width>0&&t.width<20?t.width:wd),...p]);
      if(t.name&&(DRIVE[t.highway]||t.highway==='pedestrian'||t.highway==='footway'||t.highway==='cycleway'))d.streets.push([String(t.name).slice(0,40),+(t.width>0&&t.width<20?t.width:wd),...p])}continue}
    if(t.barrier==='hedge'){if(anyIn(p))d.hedge.push(p);continue}
    if(t.barrier==='fence'||t.barrier==='guard_rail'){if(anyIn(p))d.fence.push(p);continue}
    if(t.barrier==='city_wall'||t.historic==='citywalls'){if(anyIn(p))(d.cwall||(d.cwall=[])).push(p);continue}
    if(t.barrier==='wall'){if(anyIn(p))d.wall.push(p);continue}
    if(t.natural==='tree_row'){if(anyIn(p))d.rows.push(p);continue}
    if(closed(w)){const k=classifyArea(t);if(k)addArea(k,p,t)}
  }
  for(const r of osm.rels){
    if(r.tags.type!=='multipolygon')continue;const k=classifyArea(r.tags);if(!k)continue;
    // rings are often split over several ways: join them end to end into closed rings.
    // Inner rings (islands in a lake, clearings in a forest) become 'land', painted after the outer area.
    for(const role of['outer','inner']){
      const open=[],kk=role==='outer'?k:'land';
      for(const m of r.mem){if(m.type!=='way'||(role==='outer'?(m.role&&m.role!=='outer'):m.role!=='inner'))continue;const w=osm.ways.get(m.ref);if(!w)continue;if(closed(w))addArea(kk,pts(w.refs),r.tags);else open.push(w.refs.slice())}
      while(open.length){let ring=open.shift(),grown=true;
        while(grown&&ring[0]!==ring[ring.length-1]){grown=false;
          for(let i=0;i<open.length;i++){const o=open[i],a=ring[ring.length-1];
            if(o[0]===a){ring=ring.concat(o.slice(1));open.splice(i,1);grown=true;break}
            if(o[o.length-1]===a){ring=ring.concat(o.slice(0,-1).reverse());open.splice(i,1);grown=true;break}}}
        if(ring.length>3&&ring[0]===ring[ring.length-1])addArea(kk,pts(ring),r.tags)}}
  }
  {const coast=[];for(const w of osm.ways.values())if(w.tags.natural==='coastline'){const p=pts(w.refs);if(p.length>=4)coast.push(p)}
    if(coast.length){const S=4,M=0,   // only inside the fetched area: outside it coastlines are missing and the sea would leak round their ends
      mx0=Math.floor(bx0-M),mz0=Math.floor(bz0-M),nx=Math.ceil((bx1-bx0+2*M)/S)+1,nz=Math.ceil((bz1-bz0+2*M)/S)+1,st=new Uint8Array(nx*nz),q=[];
      const cell=(x,z)=>{const i=Math.floor((x-mx0)/S),j=Math.floor((z-mz0)/S);return i<0||j<0||i>=nx||j>=nz?-1:j*nx+i};
      for(const p of coast)for(let i=0;i+3<p.length;i+=2){const ax=p[i],az=p[i+1],dx=p[i+2]-ax,dz=p[i+3]-az,L=Math.hypot(dx,dz);if(L<0.01)continue;const rx=-dz/L,rz=dx/L;
        for(let t=0;t<=L;t+=0.5){const x=ax+dx*t/L,z=az+dz*t/L;for(const[ox,oz]of[[0,0],[1.6,0],[-1.6,0],[0,1.6],[0,-1.6]]){const c=cell(x+ox,z+oz);if(c>=0)st[c]=1}}}   // thick enough that a 4-way flood cannot slip through diagonal gaps
      for(const p of coast)for(let i=0;i+3<p.length;i+=2){const ax=p[i],az=p[i+1],dx=p[i+2]-ax,dz=p[i+3]-az,L=Math.hypot(dx,dz);if(L<0.01)continue;const rx=-dz/L,rz=dx/L;
        for(let t=0;t<=L;t+=2){const x=ax+dx*t/L,z=az+dz*t/L,w=cell(x+rx*5,z+rz*5),l=cell(x-rx*5,z-rz*5);if(l>=0&&!st[l])st[l]=3;if(w>=0&&!st[w]){st[w]=2;q.push(w)}}}
      while(q.length){const c=q.pop(),i=c%nx,j=(c-i)/nx;for(const n of[i>0?c-1:-1,i<nx-1?c+1:-1,j>0?c-nx:-1,j<nz-1?c+nx:-1])if(n>=0&&!st[n]){st[n]=2;q.push(n)}}
      // run lengths of water/not water, starting with not water
      const runs=[];let cur=0,n=0;for(let c=0;c<st.length;c++){const v=st[c]===2?1:0;if(v===cur)n++;else{runs.push(n);cur=v;n=1}}runs.push(n);
      d.sea={s:S,x0:mx0,z0:mz0,nx,nz,r:runs}}}
  for(const nd of osm.nodes.values()){if(nd.tags&&nd.tags['addr:housenumber']){const x=Math.round((nd.lon-lon0)*kx*10)/10,z=Math.round(-(nd.lat-lat0)*kz*10)/10;if(inB(x,z,0))d.addr.push([String(nd.tags['addr:housenumber']).slice(0,8),x,z])}
    if(nd.tags&&nd.tags.natural==='tree'){const x=Math.round((nd.lon-lon0)*kx*10)/10,z=Math.round(-(nd.lat-lat0)*kz*10)/10;if(inB(x,z,0))d.trees.push(x,z)}}
  return d;
}
// ground surface that follows the height; surface colors are painted per vertex
const AREA_COL={grass:0x88a846,park:0x88a846,scrub:0x7f9a46,wood:0x34502a,water:0x4f8fbf,pitch:0x62a445,paved:0xbab4a8,flower:0x5a3c27,sand:0xd8c493,rock:0x8a8780,snow:0xcdd6e2,heath:0x8b8a55,wetland:0x5a6b3f};
let terMat=null;
// how open to the sky each point of the height grid is, 1 = flat or a crest, lower in hollows and at the foot of slopes
function terrainAO(T){
  const{nx,nz,s,heights:h}=T,out=new Float32Array(nx*nz),R=[Math.max(1,Math.round(8/s)),Math.max(2,Math.round(24/s))],D8=[[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1],[0,-1],[1,-1]];
  for(let j=0;j<nz;j++)for(let i=0;i<nx;i++){const y=h[j*nx+i];let o=0;
    for(const[a,b]of D8){let m=0;for(const r of R){const q=h[Math.min(nz-1,Math.max(0,j+b*r))*nx+Math.min(nx-1,Math.max(0,i+a*r))];m=Math.max(m,(q-y)/(r*s*(a&&b?1.414:1)))}o+=m/Math.sqrt(1+m*m)}
    out[j*nx+i]=Math.max(0.4,1-o/8*1.9)}
  return out}
function terrainMesh(areas,minX,maxX,minZ,maxZ){
  if(!terMat){terMat=new THREE.MeshStandardMaterial({color:0xffffff,vertexColors:true});patterned(terMat,'grass',GROUND_T)}
  const st=TER.s/2,x0=Math.max(TER.minX,minX-160),x1=Math.min(TER.maxX,maxX+160),z0=Math.max(TER.minZ,minZ-160),z1=Math.min(TER.maxZ,maxZ+160);
  const nx=Math.floor((x1-x0)/st)+1,nz=Math.floor((z1-z0)/st)+1;
  const pos=new Float32Array(nx*nz*3),col=new Float32Array(nx*nz*3),c=new THREE.Color(0x5c973c),AO=terrainAO(TER);
  const sea=new THREE.Color(TER.lake?0x5f5a3a:AREA_COL.water);   // the lake has real water (render/water.js) and a muddy shore
  // bare ground by climate and height: sand in deserts, lush in the tropics; fell, rock and snow above the tree line
  if(TER.zone==='desert')c.setHex(0xcdb382);else if(TER.zone==='dry')c.setHex(0x9d9558);else if(TER.zone==='tropic')c.setHex(0x4f8a35);else if(TER.zone==='north'||TER.zone==='arctic')c.setHex(0x4f6f36);
  if(TER.urban)c.setHex(0x8e8a83);
  if(TER.volcanic)c.setHex(0x5d6e3e);   // Iceland: mossy green-grey   // dense city: paved ground between the blocks
  const cHeath=new THREE.Color(AREA_COL.heath),cRock=new THREE.Color(AREA_COL.rock),cSnow=new THREE.Color(AREA_COL.snow),cg=new THREE.Color(),tl=TER.treeline??1e9;
  const sl=TER.snowline??1e9,snowAmt=ah=>Math.max(0,Math.min(1,(ah-sl)/25));
  const groundAt=ah=>{cg.copy(c);if(ah>sl){cg.lerp(cSnow,snowAmt(ah));return cg}if(ah>tl)cg.lerp(cHeath,Math.min(1,(ah-tl)/150));if(ah>tl+350)cg.lerp(cRock,Math.min(1,(ah-tl-350)/200));if(ah>tl+900)cg.lerp(cSnow,Math.min(1,(ah-tl-900)/150));return cg};
  for(let j=0;j<nz;j++)for(let i=0;i<nx;i++){const k=j*nx+i,x=x0+i*st,z=z0+j*st,y=hAt(x,z),cc=y<TER.sea?sea:groundAt(y+TER.base);pos[k*3]=x;pos[k*3+1]=y;pos[k*3+2]=z;col[k*3]=cc.r;col[k*3+1]=cc.g;col[k*3+2]=cc.b}
  // inner rings ('land') go last, so islands are painted back over the lake around them
  for(const a of[...areas.filter(a=>a.kind!=='land'),...areas.filter(a=>a.kind==='land')]){const isLand=a.kind==='land',cc=isLand?0:a.kind==='sand'&&TER.volcanic?0x2e2d2c:AREA_COL[a.kind];if(cc==null)continue;c.setHex(cc);const covers=a.kind!=='water'&&a.kind!=='paved';
    const i0=Math.max(0,Math.ceil((a.bb.x0-x0)/st)),i1=Math.min(nx-1,Math.floor((a.bb.x1-x0)/st)),j0=Math.max(0,Math.ceil((a.bb.z0-z0)/st)),j1=Math.min(nz-1,Math.floor((a.bb.z1-z0)/st));
    const xs=[];for(let j=j0;j<=j1;j++){polySpans(a.p,z0+j*st,xs);for(let q=0;q+1<xs.length;q+=2){const ia=Math.max(i0,Math.ceil((xs[q]-x0)/st)),ib=Math.min(i1,Math.floor((xs[q+1]-x0)/st));for(let i=ia;i<=ib;i++){const k=(j*nx+i)*3;
      if(isLand){const g2=groundAt(pos[k+1]+TER.base);col[k]=g2.r;col[k+1]=g2.g;col[k+2]=g2.b;continue}
      const sn=covers?snowAmt(pos[k+1]+TER.base):0;col[k]=c.r+(cSnow.r-c.r)*sn;col[k+1]=c.g+(cSnow.g-c.g)*sn;col[k+2]=c.b+(cSnow.b-c.b)*sn}}}}
  const idx=new Uint32Array((nx-1)*(nz-1)*6);let q=0;
  for(let j=0;j<nz-1;j++)for(let i=0;i<nx-1;i++){const a=j*nx+i,b=a+1,cI=a+nx,dI=cI+1;idx[q++]=a;idx[q++]=cI;idx[q++]=b;idx[q++]=b;idx[q++]=cI;idx[q++]=dI}
  // colour with the ambient occlusion in the alpha channel (the mesh is half the grid's step)
  const col4=new Float32Array(nx*nz*4);
  for(let j=0;j<nz;j++)for(let i=0;i<nx;i++){const k=j*nx+i,u=Math.min(TER.nx-1.001,(x0-TER.x0)/TER.s+i/2),v=Math.min(TER.nz-1.001,(z0-TER.z0)/TER.s+j/2),a=Math.floor(u),b=Math.floor(v),p=u-a,w=v-b,n=b*TER.nx+a;
    col4[k*4]=col[k*3];col4[k*4+1]=col[k*3+1];col4[k*4+2]=col[k*3+2];col4[k*4+3]=(AO[n]*(1-p)+AO[n+1]*p)*(1-w)+(AO[n+TER.nx]*(1-p)+AO[n+TER.nx+1]*p)*w;
    if(TER.lake&&pos[k*3+1]<TER.lake.y+0.5)pos[k*3+1]=TER.bed(pos[k*3],pos[k*3+2])}   // the bed of the lake; the board rides on the surface (physics keeps the grid)
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(pos,3));g.setAttribute('color',new THREE.BufferAttribute(col4,4));g.setIndex(new THREE.BufferAttribute(idx,1));g.computeVertexNormals();g._own=true;
  // Split into 8×8 tiles sharing the vertex data, each with its own bounds, so tiles outside the
  // camera's view (behind and beside it) are skipped. How far you can see ahead does not change.
  const grp=new THREE.Group(),T=8,ti=Math.ceil((nx-1)/T),tj=Math.ceil((nz-1)/T),P2=g.attributes.position,N2=g.attributes.normal;
  for(let bj=0;bj<T;bj++)for(let bi=0;bi<T;bi++){
    const i0=bi*ti,i1=Math.min(nx-1,(bi+1)*ti),j0=bj*tj,j1=Math.min(nz-1,(bj+1)*tj);if(i0>=i1||j0>=j1)continue;
    const ix=new Uint32Array((i1-i0)*(j1-j0)*6);let n=0,ylo=1e9,yhi=-1e9;
    for(let j=j0;j<j1;j++)for(let i=i0;i<i1;i++){const a=j*nx+i,b=a+1,cI=a+nx,dI=cI+1;ix[n++]=a;ix[n++]=cI;ix[n++]=b;ix[n++]=b;ix[n++]=cI;ix[n++]=dI}
    for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++){const y=pos[(j*nx+i)*3+1];if(y<ylo)ylo=y;if(y>yhi)yhi=y}
    const tg=new THREE.BufferGeometry();tg.setAttribute('position',P2);tg.setAttribute('normal',N2);tg.setAttribute('color',g.attributes.color);tg.setIndex(new THREE.BufferAttribute(ix,1));tg._own=true;
    const cx=x0+(i0+i1)/2*st,cz=z0+(j0+j1)/2*st,hx=(i1-i0)*st/2,hz=(j1-j0)*st/2,hy=(yhi-ylo)/2;
    tg.boundingSphere=new THREE.Sphere(new THREE.Vector3(cx,(ylo+yhi)/2,cz),Math.hypot(hx,hy,hz));
    const tm=new THREE.Mesh(tg,terMat);tm.receiveShadow=true;grp.add(tm)}
  return grp;
}
function worldStats(d){return{roads:d.roads.length,bld:d.bld.length,hedge:d.hedge.length,fence:d.fence.length,trees:d.trees.length/2,areas:d.areas.length}}
// Sutherland-Hodgman: clip a flat polygon [x,z,x,z...] to a rectangle (lakes and forests can reach many km away)
function clipRect(p,x0,x1,z0,z1){let pts=[];for(let i=0;i<p.length;i+=2)pts.push([p[i],p[i+1]]);
  for(const[ax,lim,keepGreater]of[[0,x0,true],[0,x1,false],[1,z0,true],[1,z1,false]]){const out=[],n=pts.length;if(!n)break;
    for(let i=0;i<n;i++){const A=pts[i],Bp=pts[(i+1)%n],ia=keepGreater?A[ax]>=lim:A[ax]<=lim,ib=keepGreater?Bp[ax]>=lim:Bp[ax]<=lim;
      if(ia)out.push(A);if(ia!==ib){const t=(lim-A[ax])/(Bp[ax]-A[ax]);out.push([A[0]+(Bp[0]-A[0])*t,A[1]+(Bp[1]-A[1])*t])}}pts=out}
  const r=[];for(const q of pts)r.push(Math.round(q[0]*10)/10,Math.round(q[1]*10)/10);return r}
// height difference across the place (m): steep valleys are wooded even when low
function terRelief(){if(!TER)return 0;let lo=1e9,hi=-1e9;for(const v of TER.heights){if(v<lo)lo=v;if(v>hi)hi=v}return hi-lo}
function validFlat(a,min){if(!Array.isArray(a)||a.length<min)return null;for(const v of a)if(typeof v!=='number'||!isFinite(v)||Math.abs(v)>5000)return null;return a}
async function buildWorldFromData(d,key){
  if(import.meta.env.DEV)window.__bt={_t:performance.now()};
  const b=Array.isArray(d.b)&&d.b.length===4&&d.b.every(v=>isFinite(v))?d.b:[-400,400,-400,400];
  const minX=Math.max(-700,b[0]),maxX=Math.min(700,b[1]),minZ=Math.max(-700,b[2]),maxZ=Math.min(700,b[3]);
  TER=terFrom(d.ter);
  if(TER&&d.sea&&Array.isArray(d.sea.r)){const sm=new Uint8Array(d.sea.nx*d.sea.nz);let c=0,v=0;for(const n of d.sea.r){if(v)sm.fill(1,c,c+n);c+=n;v^=1}
    const isSeaM=(x,z)=>{const i=Math.floor((x-d.sea.x0)/d.sea.s),j=Math.floor((z-d.sea.z0)/d.sea.s);return i>=0&&j>=0&&i<d.sea.nx&&j<d.sea.nz&&sm[j*d.sea.nx+i]===1};
    const sl=-TER.base;for(let j=0;j<TER.nz;j++)for(let i=0;i<TER.nx;i++){const k=j*TER.nx+i,x=TER.x0+i*TER.s,z=TER.z0+j*TER.s,inMask=x>=d.sea.x0&&z>=d.sea.z0&&x<d.sea.x0+d.sea.nx*d.sea.s&&z<d.sea.z0+d.sea.nz*d.sea.s;
      if(isSeaM(x,z))TER.heights[k]=sl-0.6;                                   // sea: flat at sea level, whatever the depth
      else if(TER.heights[k]<sl+0.2)TER.heights[k]=inMask?sl+0.2:sl-0.6}}     // land the coastline says is dry (harbours, polders); outside the mask the low cells are sea
  // no coastline here: nothing is sea, so places below sea level (Death Valley, the Dead Sea shore) stay land
  else if(TER&&d.seaV)TER.sea=-1e9;   // seaV: built with coastline-based sea; older saved places keep the height rule
  const B=newBuilder(key,minX,maxX,minZ,maxZ);const{R,rnd}=B;
  const inB=(x,z,m=0)=>x>minX-m&&x<maxX+m&&z>minZ-m&&z<maxZ+m;
  if(!TER)B.flat(minX-160,maxX+160,minZ-160,maxZ+160,0,M.ground);
  const terAreas=[];
  // surfaces
  const areaGeo={},AREA={grass:[M.meadow,0.012],park:[M.meadow,0.012],wood:[M.forest,0.011],scrub:[M.meadow,0.012],water:[M.water,0.015],pitch:[M.lawn,0.013],paved:[M.walk,0.014],flower:[M.soil,0.016],land:[M.ground,0.01],sand:[M.walk,0.012],rock:[M.walk,0.012],snow:[M.walk,0.012],heath:[M.meadow,0.012],wetland:[M.forest,0.012]};
  // climate: desert, tropic, temperate or north, from latitude and land cover; tree line from latitude
  {let sandA=0,greenA=0;for(const a of(Array.isArray(d.areas)?d.areas:[])){const k=String(a[0]).split(':')[0],p=validFlat(a.slice(1),6);if(!p)continue;const ar=polyArea(p);if(k==='sand')sandA+=ar;if(k==='grass'||k==='wood'||k==='scrub'||k==='heath')greenA+=ar}
    const tot=(maxX-minX)*(maxZ-minZ);let bA=0;for(const b of(Array.isArray(d.bld)?d.bld:[])){const p=validFlat(b.slice(1),6);if(p)bA+=polyArea(p)}B.urban=bA/tot>0.22;
    B.zone=climate(d.lat0||0,d.lon0||0,sandA/tot,greenA/tot);B.americas=(d.lon0||0)<-30;B.treeline=treeline(d.lat0||0);B.absH=(x,z)=>hAt(x,z)+(TER?TER.base:0);
    B.snowline=isWinter(d.lat0||0)?winterSnowline(d.lat0||0):1e9;
    B.bare=isWinter(d.lat0||0)&&['temperate','north','arctic'].includes(B.zone);   // broadleaf trees drop their leaves in winter (zone checked below)
    if(TER){TER.zone=B.zone;TER.treeline=B.treeline;TER.snowline=B.snowline;TER.urban=B.urban;TER.volcanic=isVolcanicTreeless(d.lat0||0,d.lon0||0)}}
  let grassA=0,treeBudget=12000;const grassPolys=[],lowPolys=[];
  for(const a of(Array.isArray(d.areas)?d.areas:[])){
    const kind=String(a[0]).split(':')[0],leaf={n:'needle',b:'broad'}[String(a[0]).split(':')[1]],p=validFlat(a.slice(1),6);if(!p||!AREA[kind])continue;
    const sh=new THREE.Shape();sh.moveTo(p[0],-p[1]);for(let i=2;i<p.length;i+=2)sh.lineTo(p[i],-p[i+1]);
    terAreas.push({kind,p,bb:bboxOf(p)});
    if(!TER)try{const g=new THREE.ShapeGeometry(sh);g.rotateX(-Math.PI/2);g.translate(0,AREA[kind][1],0);(areaGeo[kind]=areaGeo[kind]||[]).push(g)}catch(e){}
    const bb=bboxOf(p),ar=polyArea(p);
    if(kind==='grass'){grassA+=ar;grassPolys.push({p,bb})}
    else if(kind==='heath')lowPolys.push({p,bb,h0:0.2,h1:0.45});else if(kind==='wetland')lowPolys.push({p,bb,h0:0.8,h1:1.5});
    // forests: about one tree per 28 m² (up to 12000 trees per place), species by climate and leaf type; no tall grass under the canopy
    else if(kind==='wood'){const nt=Math.min(treeBudget,Math.round(ar/28));let n=0;for(let k=0;k<nt*3&&n<nt;k++){const x=R(bb.x0,bb.x1),z=R(bb.z0,bb.z1);if(!inB(x,z)||!pip(p,x,z)||!B.rectFree(x,x,z,z,1.1))continue;const c0=B.trees.length;B.tree(x,z,R(0.75,1.5),false,'forest',leaf);if(B.trees.length>c0)n++}treeBudget-=n;
      const nb=Math.min(120,Math.round(ar/250));for(let k=0,n=0;k<nb*4&&n<nb;k++){const x=R(bb.x0,bb.x1),z=R(bb.z0,bb.z1);if(!inB(x,z)||!pip(p,x,z)||!B.rectFree(x,x,z,z,1.5))continue;B.bush(x,z);n++}}
    else if(kind==='scrub'){const nb=Math.min(150,Math.round(ar/35));for(let k=0,n=0;k<nb*4&&n<nb;k++){const x=R(bb.x0,bb.x1),z=R(bb.z0,bb.z1);if(!inB(x,z)||!pip(p,x,z)||!B.rectFree(x,x,z,z,1.3))continue;B.bush(x,z);n++}
      grassA+=ar;grassPolys.push({p,bb})}
    else if(kind==='flower'&&ar<2000)B.bed(bb.x0,bb.x1,bb.z0,bb.z1,p);
  }
  for(const[kind,list]of Object.entries(areaGeo)){const g=mergeGeos(list);g._own=true;const m=new THREE.Mesh(g,AREA[kind][0]);m.receiveShadow=true;world.add(m)}
  BT("buildData:areas");await yieldUI();
  if(TER)world.add(terrainMesh(terAreas,minX,maxX,minZ,maxZ));
  BT("buildData:terrainMesh");await yieldUI();
  // roads
  const roadPts=[],roadHW=[],driveHW=[];const rg={r:[],p:[],s:[]};
  for(const r of(Array.isArray(d.roads)?d.roads:[])){
    const c0=String(r[0]||'p'),cls=c0[0]==='r'?'r':c0==='s'?'s':'p',sw=cls==='r'&&c0.length>1?c0[1]:null;
    const wd=clamp(+r[1]||6,1.5,20),p=validFlat(r.slice(2),4);if(!p)continue;
    roadHW.push([wd/2+(sw?2.3:0),...p]);if(cls==='r')driveHW.push([wd/2,...p]);B.mapLines.push({w:wd+(sw==='b'?4.4:sw?2.2:0),p,c:cls==='r'?'r':'p'});
    const arr=rg[cls],y=(cls==='r'?0.03:cls==='s'?0.12:0.025)+(TER?0.07:0),hw=wd/2,Y=(x,z)=>y+hAt(x,z);
    // sidewalk strips with a curb along the road ("+" normal is the right-hand side of the way)
    if(sw){const sa=rg.s,ys=0.12+(TER?0.07:0),Ys=(x,z)=>ys+hAt(x,z),sides=sw==='b'?[1,-1]:sw==='r'?[1]:[-1];
      for(let i=0;i<p.length-2;i+=2){const ax=p[i],az=p[i+1],bx=p[i+2],bz=p[i+3],L=Math.hypot(bx-ax,bz-az);if(L<0.01)continue;
        const ux=-(bz-az)/L,uz=(bx-ax)/L,sub=Math.max(1,Math.ceil(L/2.5));
        for(const sd of sides){const i0=hw+0.1,i1=hw+2.3;
          for(let q=0;q<sub;q++){const a0=q/sub,a1=(q+1)/sub,x0=ax+(bx-ax)*a0,z0=az+(bz-az)*a0,x1=ax+(bx-ax)*a1,z1=az+(bz-az)*a1;
            const P0=[x0+ux*sd*i0,z0+uz*sd*i0],P1=[x1+ux*sd*i0,z1+uz*sd*i0],Q0=[x0+ux*sd*i1,z0+uz*sd*i1],Q1=[x1+ux*sd*i1,z1+uz*sd*i1];
            sa.push(P0[0],Ys(...P0),P0[1],P1[0],Ys(...P1),P1[1],Q1[0],Ys(...Q1),Q1[1], P0[0],Ys(...P0),P0[1],Q1[0],Ys(...Q1),Q1[1],Q0[0],Ys(...Q0),Q0[1]);
            // curb face down to the road surface
            sa.push(P0[0],Ys(...P0),P0[1],P1[0],Y(...P1),P1[1],P1[0],Ys(...P1),P1[1], P0[0],Ys(...P0),P0[1],P0[0],Y(...P0),P0[1],P1[0],Y(...P1),P1[1]);
          }}}}
    for(let i=0;i<p.length-2;i+=2){const ax=p[i],az=p[i+1],bx=p[i+2],bz=p[i+3],L=Math.hypot(bx-ax,bz-az);if(L<0.01)continue;
      const nx=-(bz-az)/L*hw,nz=(bx-ax)/L*hw;
      const sub=TER?Math.max(1,Math.ceil(L/2.5)):1;
      for(let q=0;q<sub;q++){const a0=q/sub,a1=(q+1)/sub,x0=ax+(bx-ax)*a0,z0=az+(bz-az)*a0,x1=ax+(bx-ax)*a1,z1=az+(bz-az)*a1;
        arr.push(x0+nx,Y(x0+nx,z0+nz),z0+nz,x1+nx,Y(x1+nx,z1+nz),z1+nz,x1-nx,Y(x1-nx,z1-nz),z1-nz, x0+nx,Y(x0+nx,z0+nz),z0+nz,x1-nx,Y(x1-nx,z1-nz),z1-nz,x0-nx,Y(x0-nx,z0-nz),z0-nz)}
      if(cls==='r'&&wd>=5)for(let s=0;s<L;s+=25)roadPts.push(ax+(bx-ax)*s/L,az+(bz-az)*s/L)}
    for(let i=0;i<p.length;i+=2){const cx=p[i],cz=p[i+1];for(let k=0;k<8;k++){const a0=k/8*Math.PI*2,a1=(k+1)/8*Math.PI*2;{const ex1=cx+Math.cos(a1)*hw,ez1=cz+Math.sin(a1)*hw,ex0=cx+Math.cos(a0)*hw,ez0=cz+Math.sin(a0)*hw;arr.push(cx,Y(cx,cz),cz,ex1,Y(ex1,ez1),ez1,ex0,Y(ex0,ez0),ez0)}}}
  }
  for(const[cls,arr]of Object.entries(rg)){if(!arr.length)continue;const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(new Float32Array(arr),3));g.computeVertexNormals();g._own=true;
    const m=new THREE.Mesh(g,cls==='r'?M.road:cls==='s'?M.walk:M.path);m.material.side=THREE.DoubleSide;m.material.polygonOffset=true;m.material.polygonOffsetFactor=-1;m.material.polygonOffsetUnits=-4;m.receiveShadow=true;world.add(m)}
  // buildings
  const bInfo=[];
  for(const bd of(Array.isArray(d.bld)?d.bld:[])){
    const h=clamp(+bd[0]||7,2,420),p=validFlat(bd.slice(1),6);if(!p)continue;const bb=bboxOf(p);if(!inB((bb.x0+bb.x1)/2,(bb.z0+bb.z1)/2,30))continue;
    let base=0;if(TER){base=1e9;for(let i=0;i<p.length;i+=2)base=Math.min(base,hAt(p[i],p[i+1]));base-=0.3}
    const ar=polyArea(p),villa=!B.urban&&ar<=350&&h<=10&&ar>=25,mid=!villa&&ar<=1500&&h<=20&&B.zone!=='desert'&&B.zone!=='dry';
    // town houses and apartment blocks get pitched roofs: terracotta in the south, darker further north
    if(mid){const south=Math.abs(d.lat0||0)<50&&!((d.lon0||0)>95&&(d.lat0||0)>18);   // East Asia: dark tiled roofs
      B.house(p,base,Math.max(3,h-Math.min(4,Math.sqrt(ar)*0.3)),{gable:true,wall:B.pick([0xd9cdb4,0xe6dcc8,0xc9b9a0,0xb3ada4,0xe8d5b0,0xd4a77a]),roof:south?B.pick([0xa8543a,0xb5603f,0x9a4a33]):B.pick([0x3b3e44,0x6b2f24,0x4a4644]),door:B.pick(DOOR_COLS)})}
    else
    B.house(p,base,villa?clamp(h*0.55,2.7,5.8):h,villa?{}:{gable:false,wall:B.zone==='desert'?B.pick([0xc89f6a,0xd2b07a,0xbf8f5a,0xe0c9a0]):B.pick([0xb3ada4,0xd9cdb4,0x9c4a32,0xc9c2b6,0x8e8a84]),roof:B.zone==='desert'?0x9c7a55:0x55585e,door:ar>60?B.pick(DOOR_COLS):null});
    B.addObs({t:'p',pts:p,h,y0:base,x0:bb.x0,x1:bb.x1,z0:bb.z0,z1:bb.z1});bInfo.push({p,bb,area:polyArea(p),h});
  }
  // street names and house numbers (worlds fetched before 2026-12-19 have none)
  for(const st of(Array.isArray(d.streets)?d.streets:[])){const p=validFlat(st.slice(2),4);if(p&&typeof st[0]==='string')B.streets.push({name:st[0],w:clamp(+st[1]||8,3,20),pts:p})}
  {const ad=(Array.isArray(d.addr)?d.addr:[]).filter(a=>typeof a[0]==='string'&&isFinite(a[1])&&isFinite(a[2]));
    for(const H of B.houses){let gx=0,gz=0;const m=H.p.length/2;for(let i=0;i<m;i++){gx+=H.p[i*2];gz+=H.p[i*2+1]}gx/=m;gz/=m;
      let best=null,bd=8;for(const a of ad){if(pip(H.p,a[1],a[2])){best=a;break}const dd=Math.hypot(a[1]-gx,a[2]-gz);if(dd<bd){bd=dd;best=a}}
      if(best)H.num=best[0]}}
  // hedges, fences, walls
  for(const[kind,list]of[['hedge',d.hedge],['fence',d.fence],['wall',d.wall],['cwall',d.cwall]]){
    for(const ln of(Array.isArray(list)?list:[])){const p=validFlat(ln,4);if(!p)continue;const h=kind==='hedge'?R(1.1,1.4):kind==='cwall'?9:undefined;for(let i=0;i<p.length-2;i+=2)B.line(kind==='cwall'?'wall':kind,p[i],p[i+1],p[i+2],p[i+3],h)}
  }
  BT("buildData:houses");await yieldUI();
  // trees
  const tr=validFlat(Array.isArray(d.trees)?d.trees:[],0)||[];
  for(let i=0;i+1<tr.length;i+=2){const x=tr[i],z=tr[i+1];if(inB(x,z)&&B.rectFree(x,x,z,z,1.2))B.tree(x,z,R(0.75,1.5),false,'street')}
  for(const ln of(Array.isArray(d.rows)?d.rows:[])){const p=validFlat(ln,4);if(!p)continue;for(let i=0;i<p.length-2;i+=2){const L=Math.hypot(p[i+2]-p[i],p[i+3]-p[i+1]);for(let s=0;s<L;s+=8){const x=p[i]+(p[i+2]-p[i])*s/L,z=p[i+1]+(p[i+3]-p[i+1])*s/L;if(inB(x,z)&&B.rectFree(x,x,z,z,1.5))B.tree(x,z,R(0.8,1.4))}}}
  // gardens and open ground that OpenStreetMap does not include
  B.treeBudget=treeBudget;
  BT("buildData:trees");await yieldUI();
  const fg=fillGardens(B,{minX,maxX,minZ,maxZ,pip,roads:roadHW,driveRoads:driveHW,blds:bInfo,blocked:terAreas.filter(a=>a.kind!=='land'),isSea:(x,z)=>!!TER&&hAt(x,z)<TER.sea,
    woodland:B.urban||isVolcanicTreeless(d.lat0||0,d.lon0||0)?null:B.zone==='tropic'?'jungle':B.zone==='north'||B.zone==='arctic'||(B.zone==='temperate'&&TER&&(TER.base>700||terRelief()>250))?'forest':null});
  BT("buildData:gardens");await yieldUI();
  // tall grass in green areas and gardens, sparser the more there is (about 90 000 clumps)
  const sp=clamp(Math.sqrt((grassA+fg.plotA+fg.fieldA*0.8)/200000),0.7,2.0);
  for(const g of grassPolys)B.regions.push({x0:Math.max(g.bb.x0,minX),x1:Math.min(g.bb.x1,maxX),z0:Math.max(g.bb.z0,minZ),z1:Math.min(g.bb.z1,maxZ),poly:g.p,s:sp,h0:0.7,h1:1.4,hue:0.21});
  for(const g of fg.plots)B.regions.push({x0:Math.max(g.bb.x0,minX),x1:Math.min(g.bb.x1,maxX),z0:Math.max(g.bb.z0,minZ),z1:Math.min(g.bb.z1,maxZ),poly:g.poly,s:sp,h0:0.7,h1:1.3,hue:0.23});
  for(const g of lowPolys)B.regions.push({x0:Math.max(g.bb.x0,minX),x1:Math.min(g.bb.x1,maxX),z0:Math.max(g.bb.z0,minZ),z1:Math.min(g.bb.z1,maxZ),poly:g.p,s:sp,h0:g.h0,h1:g.h1,hue:0.2});
  // open land: tall grass, but none in the desert and only low fell grass above the tree line
  for(const g of fg.fields){if(B.zone==='desert'||B.urban)continue;if(B.zone==='dry'){B.regions.push({...g,s:sp*1.3,h0:0.35,h1:0.75,hue:0.13});continue}const ah=B.absH((g.x0+g.x1)/2,(g.z0+g.z1)/2);
    if(ah>B.treeline+600)continue;const fell=ah>B.treeline;B.regions.push({...g,s:sp*1.15,h0:fell?0.2:0.65,h1:fell?0.45:1.3,hue:0.19})}
  // quick race: rings on the streets
  let route=[],start,pool=[];
  // a route of long straights between free points on the streets (also used for the area's generated tracks)
  const lineRouteFrom=(rr,legs)=>{if(pool.length<8)return null;const pick=a=>a[Math.floor(rr()*a.length)];const s=pick(pool);let cur=s;const used=[s],rt=[];
    for(let leg=0;leg<legs;leg++){const cand=pool.filter(q=>{const dd=Math.hypot(q.x-cur.x,q.z-cur.z);return dd>70&&dd<260&&used.every(u=>Math.hypot(u.x-q.x,u.z-q.z)>50)});
      if(!cand.length)break;cur=pick(cand);used.push(cur);rt.push({x:cur.x,z:cur.z})}
    return{start:{x:s.x,z:s.z},route:rt}};
  // GPS-like routes along the street network (world/routes.js); the straight-line picker above is the fallback
  const roadGraph=buildRoadGraph((Array.isArray(d.roads)?d.roads:[]).filter(q=>validFlat(q.slice(2),4)),(x,z)=>inB(x,z,-15));
  // wilderness legs where the streets are thin (m of road per m²): built on first use
  const roadDensity=roadGraph.length/Math.max(1,(maxX-minX-30)*(maxZ-minZ-30)),wildShare=roadDensity<0.006?0.6:roadDensity<0.012?0.3:0;W_DEBUG.roadDensity=roadDensity;
  let roadGen=null,genReady=false;
  const prepGen=()=>{if(genReady)return;genReady=true;
    const tcell=10,tnx=Math.ceil((maxX-minX)/tcell),tc=new Uint16Array(tnx*Math.ceil((maxZ-minZ)/tcell)),tk=(x,z)=>Math.floor((z-minZ)/tcell)*tnx+Math.floor((x-minX)/tcell);
    for(const t of B.trees){const k=tk(t.x,t.z);if(k>=0&&k<tc.length)tc[k]+=t.s>1.02?2:1}
    const roadCell=new Set();for(const rw of roadHW)for(let i=1;i+3<rw.length;i+=2){const ax=rw[i],az=rw[i+1],bx=rw[i+2],bz=rw[i+3],L=Math.hypot(bx-ax,bz-az),n=Math.max(1,Math.ceil(L/5));for(let q=0;q<=n;q++)roadCell.add(tk(ax+(bx-ax)*q/n,az+(bz-az)*q/n))}
    const water=terAreas.filter(a=>a.kind==='water');
    const wild=buildWildGrid({minX:minX+15,maxX:maxX-15,minZ:minZ+15,maxZ:maxZ-15},{
      blocked:(x,z)=>(TER&&hAt(x,z)<TER.sea)||water.some(a=>x>a.bb.x0&&x<a.bb.x1&&z>a.bb.z0&&z<a.bb.z1&&pip(a.p,x,z))||B.solidAt(x,z,3),
      forest:(x,z)=>Math.min(1,(tc[tk(x,z)]||0)/8),road:(x,z)=>roadCell.has(tk(x,z)),height:(x,z)=>hAt(x,z)});
    roadGen=makeRouteGen(roadGraph,wild,wildShare)};
  const genRouteFrom=(rr,legs)=>{prepGen();return(roadGen&&roadGen(rr,legs))||lineRouteFrom(rr,legs)};
  if(roadPts.length>=8){
    const cnt=roadPts.length/2,ptAt=i=>({x:roadPts[i*2],z:roadPts[i*2+1]});
    const inside=[];for(let i=0;i<cnt;i++){const q=ptAt(i);if(inB(q.x,q.z,-15)&&B.rectFree(q.x-2,q.x+2,q.z-2,q.z+2,1.5))inside.push(q)}
    pool=inside.length>=8?inside:Array.from({length:cnt},(_,i)=>ptAt(i));
    const g=genRouteFrom(rnd,9);if(g){start=g.start;route=g.route}
  }
  if(route.length<2){start={x:(minX+maxX)/2,z:(minZ+maxZ)/2};route=[0,1,2,3].map(k=>({x:start.x+Math.cos(k*1.6)*Math.min(120,(maxX-minX)/3),z:start.z+Math.sin(k*1.6)*Math.min(120,(maxZ-minZ)/3)}))}
  BT("buildData:rest");await yieldUI();
  return finishWorld(B,route,{x:start.x,z:start.z},{label:String(d.name||'Riktig karta').slice(0,60),osm:true,mapAreas:terAreas,lat0:d.lat0,lon0:d.lon0,roadPool:pool,genRouteFrom});
}

function routeLength(route,start){let len=0,prev=start;for(const p of route){len+=Math.hypot(p.x-prev.x,p.z-prev.z);prev=p}return len}
function setRoute(route,start){
  for(const m of W.rings)world.remove(m);
  let prev=start;
  W.rings=route.map(p=>{const m=new THREE.Mesh(G.ring,ringMat.later);m.position.set(p.x,hAt(p.x,p.z)+3.2,p.z);m.rotation.y=Math.atan2(p.x-prev.x,p.z-prev.z);prev=p;world.add(m);return m});
  W.route=route;W.start=start;
}
function resetCounters(){W.cutArea=0;W.flowersCut=0;W.cut={bush:0,hedge:0,fence:0,small:0,big:0};W.hedgeM=0}
function setFlower(i){
  const f=W.flowers[i],s=f.alive?1:0;D.rotation.set(0,0,0);
  D.position.set(f.x,f.y+f.h,f.z);D.scale.set(s,s,s);D.updateMatrix();W.heads.setMatrixAt(i,D.matrix);
  D.position.set(f.x,f.y,f.z);D.scale.set(s,f.h*s,s);D.updateMatrix();W.stems.setMatrixAt(i,D.matrix);
}
function setTree(i){
  const t=W.trees[i],sp=SPECIES[t.sp],m=W.spMesh[t.sp];D.rotation.set(0,t.sp===4?t.ry:0,0);D.position.set(t.x,t.y,t.z);
  if(t.alive)D.scale.set(...sp.ts(t.s));else{const w=sp.ts(t.s)[0]*1.08;D.scale.set(w,w?0.32:0,w)}
  D.updateMatrix();m.tr.setMatrixAt(t.li,D.matrix);
  const k=t.alive?1:0,cs=sp.cs(t.s);D.position.set(t.x+(sp.cx?Math.sin(t.ry)*0:0),t.y+sp.cy*t.s,t.z);D.rotation.set(0,t.ry,0);D.scale.set(cs[0]*k,cs[1]*k,cs[2]*k);
  if(t.sp===4){D.position.x+=Math.cos(t.ry)*sp.cx*t.s*0.95;D.position.z-=Math.sin(t.ry)*sp.cx*t.s*0.95}
  D.updateMatrix();m.cr.setMatrixAt(t.li,D.matrix);
}
function setBush(i){
  const b=W.bushes[i];D.rotation.set(0,b.ry,0);
  if(b.alive){D.position.set(b.x,b.y+b.r*0.55,b.z);D.scale.set(b.r,b.r*0.85,b.r)}else{D.position.set(b.x,b.y+0.05,b.z);D.scale.set(b.r*0.6,b.r*0.14,b.r*0.6)}
  D.updateMatrix();W.bushMesh.setMatrixAt(i,D.matrix);
}
function setLinePiece(mesh,h,i,stub){const hh=h.alive?h.h:stub;D.rotation.set(0,h.ry,0);D.position.set(h.cx,h.y+hh/2,h.cz);D.scale.set(h.len,hh,h.th);D.updateMatrix();mesh.setMatrixAt(i,D.matrix)}
function setFence(i){setLinePiece(W.fenceMesh,W.fences[i],i,0.22)}
function setHedge(i){setLinePiece(W.hedgeMesh,W.hedges[i],i,0.28)}
function resetWorld(){
  W.grass.reset();recentBurn.length=0;
  W.flowers.forEach((f,i)=>{f.alive=true;setFlower(i)});
  W.trees.forEach((t,i)=>{t.alive=true;setTree(i)});W.bushes.forEach((b,i)=>{b.alive=true;setBush(i)});W.hedges.forEach((h,i)=>{h.alive=true;setHedge(i)});W.fences.forEach((h,i)=>{h.alive=true;setFence(i)});
  for(const m of[W.heads,W.stems,...W.spMesh.flatMap(q=>[q.tr,q.cr]),W.bushMesh,W.hedgeMesh,W.fenceMesh])m.instanceMatrix.needsUpdate=true;
  Phys.clearLoose();Phys.buildPhysics(W,W.terrain);
  resetCounters();
}
let qStamp=0;
function nearObs(x,z,rad,fn){
  qStamp++;const i0=clamp(Math.floor((x-rad-W.ox)/OC),0,W.onx-1),i1=clamp(Math.floor((x+rad-W.ox)/OC),0,W.onx-1),
    j0=clamp(Math.floor((z-rad-W.oz)/OC),0,W.onz-1),j1=clamp(Math.floor((z+rad-W.oz)/OC),0,W.onz-1);
  for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++)for(const o of W.ogrid[j*W.onx+i]){if(o._q===qStamp)continue;o._q=qStamp;fn(o)}
}

// ---------- the board
const SHAPES={
  arrow:{name:'Pil',desc:'Smidig och lite snabbare. Bra allround.',hw:0.64,hl:1.18,top:1,turn:1.15,make(){const s=new THREE.Shape();
    s.moveTo(0,1.32);s.bezierCurveTo(0.16,1.12,0.46,0.5,0.67,-0.2);s.lineTo(0.6,-0.95);s.quadraticCurveTo(0.55,-1.1,0.38,-1.05);s.lineTo(0,-0.78);
    s.lineTo(-0.38,-1.05);s.quadraticCurveTo(-0.55,-1.1,-0.6,-0.95);s.lineTo(-0.67,-0.2);s.bezierCurveTo(-0.46,0.5,-0.16,1.12,0,1.32);return s}},
  classic:{name:'Klassisk',desc:'Stabil och förlåtande i svängarna.',hw:0.6,hl:1.17,top:0,turn:1,make(){const s=new THREE.Shape(),w=0.56,l=1.12;
    s.moveTo(-w,-l+0.3);s.lineTo(-w,l-0.55);s.bezierCurveTo(-w,l-0.05,-0.22,l+0.06,0,l+0.06);s.bezierCurveTo(0.22,l+0.06,w,l-0.05,w,l-0.55);
    s.lineTo(w,-l+0.3);s.quadraticCurveTo(w,-l,w-0.3,-l);s.lineTo(-w+0.3,-l);s.quadraticCurveTo(-w,-l,-w,-l+0.3);return s}},
  disc:{name:'Skiva',desc:'Bredast klipp, tyngre i svängarna.',hw:0.84,hl:0.98,top:-1,turn:0.85,make(){const s=new THREE.Shape();s.absellipse(0,0,0.8,0.94,0,Math.PI*2,false,0);return s}},
  katana:{name:'Katana',desc:'Högst toppfart, men smalt klipp.',hw:0.46,hl:1.38,top:3,turn:0.92,make(){const s=new THREE.Shape();
    s.moveTo(0,1.48);s.bezierCurveTo(0.12,1.32,0.38,0.95,0.4,0.5);s.lineTo(0.4,-1.15);s.quadraticCurveTo(0.4,-1.3,0.25,-1.3);s.lineTo(-0.25,-1.3);
    s.quadraticCurveTo(-0.4,-1.3,-0.4,-1.15);s.lineTo(-0.4,0.5);s.bezierCurveTo(-0.38,0.95,-0.12,1.32,0,1.48);return s}},
};
const DECKS=[[0x14161a,'Svart'],[0xf4f2ec,'Vit'],[0xe0322a,'Röd'],[0x1f5fff,'Blå'],[0x0f9e6c,'Grön'],[0xffc400,'Gul'],[0x6c3cff,'Lila'],[0xff6fb0,'Rosa']];
const BLADES=[[0x22e5ff,'Is'],[0xff2bd6,'Magenta'],[0x9dff2b,'Lime'],[0xff7a1a,'Orange'],[0xff2b2b,'Röd'],[0xffd23f,'Guld'],[0xeef4ff,'Vit']];
const SUITS=[[0x2b3a8f,'Marin'],[0x1b1d22,'Svart'],[0xc6282b,'Röd'],[0x2f7a3a,'Grön'],[0xf1efe9,'Vit'],[0xff7a1a,'Orange']];
const PATTERNS=[['ren','Ren'],['rand','Rand'],['flammor','Flammor'],['tiger','Tiger'],['rutor','Rutor'],['kolfiber','Kolfiber']];
let cfg={shape:'arrow',deck:0x14161a,pattern:'flammor',blade:0x22e5ff,suit:0x2b3a8f,edge:'rakblad'};
try{const s=JSON.parse(store.get('hk-board')||'null');if(s&&SHAPES[s.shape])cfg=Object.assign(cfg,s)}catch(e){}
if(!EDGES[cfg.edge])cfg.edge='rakblad';TIER=EDGES[cfg.edge].tiers;

function deckTexture(){
  const cv=document.createElement('canvas');cv.width=512;cv.height=1024;const g=cv.getContext('2d');
  const base=hex6(cfg.deck),acc=hex6(cfg.blade);
  const light=new THREE.Color(cfg.deck).getHSL({}).l>0.6;
  g.fillStyle=base;g.fillRect(0,0,512,1024);
  const r=rngFrom(hashStr(cfg.pattern+cfg.deck));
  if(cfg.pattern==='rand'){
    g.fillStyle=acc;g.fillRect(222,0,68,1024);
    g.fillStyle=light?'rgba(0,0,0,.5)':'rgba(255,255,255,.7)';g.fillRect(196,0,8,1024);g.fillRect(308,0,8,1024);
  }else if(cfg.pattern==='flammor'){
    const layers=[[acc,1],['#ffd23f',0.68],['#fff6d8',0.38]];
    for(const[col,len]of layers){
      g.fillStyle=col;g.beginPath();g.moveTo(0,0);
      const n=7;for(let k=0;k<n;k++){const x0=k*512/n,x1=(k+1)*512/n,tip=(380+r()*320)*len;
        g.bezierCurveTo(x0+20,tip*0.45,x0+(x1-x0)*0.2,tip*0.8,x0+(x1-x0)*0.55,tip);
        g.bezierCurveTo(x0+(x1-x0)*0.45,tip*0.6,x1-10,tip*0.3,x1,tip*0.12)}
      g.lineTo(512,0);g.closePath();g.fill();
    }
  }else if(cfg.pattern==='tiger'){
    g.fillStyle=light?'#15171b':acc;
    for(let k=0;k<16;k++){const y=40+k*62+r()*20,len=120+r()*160,th=14+r()*18;
      for(const side of[0,1]){g.beginPath();const sx=side?512:0,dir=side?-1:1;
        g.moveTo(sx,y-th);g.quadraticCurveTo(sx+dir*len*0.6,y-th*0.4+r()*20,sx+dir*len,y+r()*30);g.quadraticCurveTo(sx+dir*len*0.5,y+th*0.6,sx,y+th);g.fill()}}
  }else if(cfg.pattern==='rutor'){
    const sz=64;for(let y=0;y<1024;y+=sz)for(let x=0;x<512;x+=sz)if(((x+y)/sz)%2===0){g.fillStyle=acc;g.globalAlpha=0.9;g.fillRect(x,y,sz,sz)}
    g.globalAlpha=1;
  }else if(cfg.pattern==='kolfiber'){
    const sz=16;for(let y=0;y<1024;y+=sz)for(let x=0;x<512;x+=sz){const hz=((x+y)/sz)%2===0;
      const gr=hz?g.createLinearGradient(x,y,x+sz,y):g.createLinearGradient(x,y,x,y+sz);
      gr.addColorStop(0,'rgba(0,0,0,.45)');gr.addColorStop(0.5,'rgba(255,255,255,.14)');gr.addColorStop(1,'rgba(0,0,0,.45)');g.fillStyle=gr;g.fillRect(x,y,sz,sz)}
    g.fillStyle=acc;g.fillRect(0,0,512,10);g.fillRect(0,1014,512,10);
  }
  // foot pads with grip
  for(const y0 of[300,600]){
    g.fillStyle='rgba(10,12,14,.55)';g.beginPath();
    if(g.roundRect)g.roundRect(110,y0,292,150,40);else g.rect(110,y0,292,150);g.fill();
    g.fillStyle='rgba(255,255,255,.07)';for(let k=0;k<500;k++){g.fillRect(115+r()*282,y0+5+r()*140,2,2)}
  }
  const sh=g.createLinearGradient(0,0,512,0);sh.addColorStop(0,'rgba(0,0,0,.18)');sh.addColorStop(0.45,'rgba(255,255,255,.10)');sh.addColorStop(1,'rgba(0,0,0,.22)');
  g.fillStyle=sh;g.fillRect(0,0,512,1024);
  const tex=new THREE.CanvasTexture(cv);tex.colorSpace=THREE.SRGBColorSpace;tex.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());
  return tex;
}

const board=new THREE.Group();board.rotation.order='YXZ';scene.add(board);
let laserFX=null,parts=null,edgeMat=null,glowMat=null,glow2Mat=null,thrMat=null,curShape=SHAPES.arrow;
const rider=new THREE.Group();board.add(rider);
const suitMat=new THREE.MeshLambertMaterial({color:cfg.suit}),skin=new THREE.MeshLambertMaterial({color:0xf0c8a0}),helmMat=new THREE.MeshStandardMaterial({color:cfg.blade,roughness:0.3,metalness:0.4});
const visor=new THREE.MeshStandardMaterial({color:0x101418,roughness:0.15,metalness:0.8});shine(helmMat,visor);
// the rider stands sideways (left foot forward) and is animated every frame
const RIDER=createRider({suit:suitMat,skin,helm:helmMat,visor,shoe:new THREE.MeshLambertMaterial({color:0x26282c})});rider.add(RIDER.root);
// the rider's body (Quaternius, CC0), driven by the skeleton above; the box rider shows until it has loaded
let riderModel=null;loadRiderModel(RIDER,{suit:suitMat,helm:helmMat,visor}).then(m=>{riderModel=m}).catch(e=>console.warn('rider model',e));
let leanS=0,latA=0,lastV={h:0,vx:0,vy:0,vz:0},accW=new THREE.Vector3(),_balQ=new THREE.Quaternion(),_ua=new THREE.Vector3(),mountLand=0,touchT=0,safeT=0,safePos=null,stuckT=0;

// Where the board and the rider are while getting going. Everything is worked out standing upright on the ground
// just behind the board's place, then turned into the board's own frame, where both groups live.
const mount=createMount(Phys.RIDE_MIN*0.85),RUN_POSE={w:0,phase:0,legs:0,hold:0,tuck:0};
const _mP=new THREE.Vector3(),_mQ=new THREE.Quaternion(),_mI=new THREE.Quaternion(),_mE=new THREE.Euler(),_mC=new THREE.Vector3(),_mC2=new THREE.Quaternion(),MOUNT_BACK=0.7;
const backOnFoot=()=>{standAt=null;mount.set('hold');P.vx=P.vy=P.vz=0};   // put back on the track: standing, board in hand
function poseMount(){
  const m=mount;
  if(state==='garage'||state==='menu'||(m.D===1&&m.R===1)){RUN_POSE.w=RUN_POSE.legs=RUN_POSE.hold=RUN_POSE.tuck=0;
    rider.position.set(0,0,0);rider.quaternion.identity();parts.position.set(0,0,0);parts.quaternion.identity();parts.scale.setScalar(1);return RUN_POSE}
  const sm=u=>u*u*(3-2*u),R=sm(m.R),D=sm(m.D),leap=m.state==='leap'||m.state==='drop';
  RUN_POSE.w=1-R;RUN_POSE.phase=m.phase;RUN_POSE.legs=m.legs;RUN_POSE.hold=1-m.D;RUN_POSE.tuck=Math.sin(Math.PI*m.R)*(leap?1:0.35);
  const fx=Math.sin(P.h),fz=Math.cos(P.h),gx=P.x-fx*MOUNT_BACK,gz=P.z-fz*MOUNT_BACK;
  const dg=hAt(gx,gz)-hAt(P.x,P.z);   // the ground under the feet, relative to the ground under the board (which may be a ramp)
  board.updateMatrixWorld(true);_mI.copy(board.quaternion).invert();
  _mP.set(gx,P.gy+dg,gz);board.worldToLocal(_mP);
  _mQ.setFromAxisAngle(_mC.set(0,1,0),P.h).premultiply(_mI);
  // the board in the hand: on edge beside the right hip, deck toward the body, nose a little up
  const bob=Math.cos(m.phase*Math.PI*4)*0.03*m.legs;
  _mC.set(-0.42,0.93+bob,0.12).applyQuaternion(_mQ).add(_mP);
  _mC2.setFromEuler(_mE.set(-0.14+Math.sin(m.phase*Math.PI*2)*0.05*m.legs,0,-1.42)).premultiply(_mQ);
  // dropped: it swings down flat and skims ahead, and the rider catches up in the jump
  // (it shoots forward first and only then swings in, so it passes beside the legs and not through them)
  const ahead=0.95*(1-R),go=leap?1-(1-m.D)**2:D,swing=leap?sm(clamp((m.D-0.35)/0.65,0,1)):D;
  parts.position.set(_mC.x*(1-swing),_mC.y*(1-m.D*m.D),_mC.z*(1-go)+ahead*go);
  parts.quaternion.copy(_mC2).slerp(_mI.identity(),swing);parts.scale.setScalar(0.84+0.16*D);
  rider.position.copy(_mP).multiplyScalar(1-R);rider.position.y+=Math.sin(Math.PI*m.R)*(leap?0.34:0.1);
  rider.quaternion.copy(_mQ).slerp(_mI.identity(),R);
  return RUN_POSE;
}
// The board hangs from the hand: once the body has its pose, the board is moved so its handle lies in the palm.
const _hA=new THREE.Vector3(),_hB=new THREE.Vector3();
function gripBoard(){
  if(!riderModel||RUN_POSE.w===0||bail)return;const k=(1-mount.D)**2;if(k<0.001)return;
  board.updateMatrixWorld(true);riderModel.palm(_hA);handle.getWorldPosition(_hB);
  board.worldToLocal(_hA);board.worldToLocal(_hB);parts.position.addScaledVector(_hA.sub(_hB),k);parts.updateMatrixWorld(true);
}
function buildBoard(){
  if(parts){parts.remove(capSlot,handle);board.remove(parts);parts.traverse(o=>{if(o.isMesh){o.geometry.dispose();(Array.isArray(o.material)?o.material:[o.material]).forEach(m=>{if(m.map)m.map.dispose();m.dispose()})}})}
  curShape=SHAPES[cfg.shape];
  const shape=curShape.make();
  const geo=new THREE.ExtrudeGeometry(shape,{depth:0.07,bevelEnabled:true,bevelThickness:0.025,bevelSize:0.04,bevelSegments:3,curveSegments:32});
  geo.computeBoundingBox();const bb=geo.boundingBox,bw=bb.max.x-bb.min.x,bh=bb.max.y-bb.min.y;
  const tex=deckTexture();tex.repeat.set(1/bw,1/bh);tex.offset.set(-bb.min.x/bw,-bb.min.y/bh);
  geo.rotateX(-Math.PI/2);geo.rotateY(Math.PI);geo.translate(0,-0.035,0);
  const capMat=new THREE.MeshStandardMaterial({map:tex,roughness:0.4,metalness:0.25});
  edgeMat=new THREE.MeshStandardMaterial({color:0xdfe7ee,metalness:0.6,roughness:0.2,emissive:cfg.blade,emissiveIntensity:0.3});shine(edgeMat);
  parts=new THREE.Group();
  parts.add(new THREE.Mesh(geo,[capMat,edgeMat]));
  const sg=new THREE.ShapeGeometry(shape,24);sg.rotateX(-Math.PI/2);sg.rotateY(Math.PI);
  glowMat=new THREE.MeshBasicMaterial({color:cfg.blade,transparent:true,opacity:0.7,blending:THREE.AdditiveBlending,depthWrite:false,side:THREE.DoubleSide});
  const g1=new THREE.Mesh(sg,glowMat);g1.scale.set(0.88,1,0.88);g1.position.y=-0.075;parts.add(g1);
  glow2Mat=new THREE.MeshBasicMaterial({color:cfg.blade,transparent:true,opacity:0.2,blending:THREE.AdditiveBlending,depthWrite:false,side:THREE.DoubleSide});
  const g2=new THREE.Mesh(sg.clone(),glow2Mat);g2.scale.set(1.5,1,1.4);g2.position.y=-0.32;parts.add(g2);
  thrMat=new THREE.MeshBasicMaterial({color:cfg.blade});
  const tg=new THREE.CylinderGeometry(0.13,0.1,0.07,16);
  for(const z of[curShape.hl*0.5,-curShape.hl*0.5]){const t=new THREE.Mesh(tg,thrMat);t.position.set(0,-0.09,z);parts.add(t)}
  const fin=new THREE.Mesh(new THREE.BoxGeometry(0.025,0.12,0.34),edgeMat);fin.position.set(0,0.09,-curShape.hl*0.78);parts.add(fin);
  if(cfg.edge==='laser'){
    const pts=shape.getPoints(48).map(p=>new THREE.Vector3(-p.x*1.05,0,p.y*1.05));
    const tube=new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts,true),140,0.022,6,true);
    const lc=new THREE.Color(cfg.blade).lerp(new THREE.Color(0xffffff),0.45);
    parts.add(new THREE.Mesh(tube,new THREE.MeshBasicMaterial({color:lc})));
    const halo=new THREE.Mesh(tube.clone(),new THREE.MeshBasicMaterial({color:cfg.blade,transparent:true,opacity:0.35,blending:THREE.AdditiveBlending,depthWrite:false}));
    halo.scale.set(1.04,3,1.04);parts.add(halo);
    const gp=shape.getPoints(64);
    const ringGeo=(k1,k2)=>{const o=new THREE.Shape(gp.map(q=>new THREE.Vector2(q.x*k2,q.y*k2)));o.holes.push(new THREE.Path(gp.slice().reverse().map(q=>new THREE.Vector2(q.x*k1,q.y*k1))));const g=new THREE.ShapeGeometry(o,1);g.rotateX(-Math.PI/2);g.rotateY(Math.PI);return g};
    const am=op=>new THREE.MeshBasicMaterial({color:cfg.blade,transparent:true,opacity:op,blending:THREE.AdditiveBlending,depthWrite:false,side:THREE.DoubleSide});
    const fan1=new THREE.Mesh(ringGeo(1.03,1.25),am(0.7)),fan2=new THREE.Mesh(ringGeo(1.25,1.75),am(0.22));
    fan1.position.y=fan2.position.y=0.005;parts.add(fan1,fan2);
    const sw=curShape.hw*2.4,sl=2.2,sg=new THREE.PlaneGeometry(sw,sl,1,1);sg.rotateX(-Math.PI/2);
    const c=new THREE.Color(cfg.blade);sg.setAttribute('color',new THREE.BufferAttribute(new Float32Array([0,0,0,0,0,0,c.r,c.g,c.b,c.r,c.g,c.b]),3));
    const sheetMat=new THREE.MeshBasicMaterial({vertexColors:true,transparent:true,opacity:0.6,blending:THREE.AdditiveBlending,depthWrite:false,side:THREE.DoubleSide});
    const sheet=new THREE.Mesh(sg,sheetMat);sheet.position.set(0,0.01,curShape.hl+sl/2-0.1);parts.add(sheet);
    const beamG=new THREE.BoxGeometry(sw,0.02,0.03),beamL=new THREE.Mesh(beamG,new THREE.MeshBasicMaterial({color:new THREE.Color(cfg.blade).lerp(new THREE.Color(0xffffff),0.6)}));
    beamL.position.set(0,0.01,curShape.hl+sl-0.15);parts.add(beamL);
    laserFX={fan1,fan2,sheet,beamL,sl};
  }else laserFX=null;
  parts.add(capSlot,handle);board.add(parts);board.traverse(o=>{if(o.isMesh)o.castShadow=!o.material.transparent});   // light and glow cast no shadow
  suitMat.color.setHex(cfg.suit);helmMat.color.setHex(cfg.blade);
  trailMat.color.setHex(0xffffff);trailCol.setHex(cfg.blade);
}

// light trail
const TN=42,trailCol=new THREE.Color(cfg.blade);
const trailMat=new THREE.MeshBasicMaterial({vertexColors:true,transparent:true,blending:THREE.AdditiveBlending,depthWrite:false,side:THREE.DoubleSide});
const trails=[0,1].map(()=>{
  const pos=new Float32Array(TN*2*3),col=new Float32Array(TN*2*3),idx=[];
  for(let i=0;i<TN-1;i++){const a=i*2;idx.push(a,a+1,a+2,a+1,a+3,a+2)}
  const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.BufferAttribute(pos,3));geo.setAttribute('color',new THREE.BufferAttribute(col,3));geo.setIndex(idx);
  const m=new THREE.Mesh(geo,trailMat);m.frustumCulled=false;scene.add(m);return{pos,col,geo,hist:[]};
});
const tipV=new THREE.Vector3();
function updateTrails(sp){
  board.updateMatrixWorld(true);
  const inten=clamp((sp-6)/16,0,1);
  trails.forEach((tr,side)=>{
    tipV.set((side?1:-1)*curShape.hw*0.92,-0.02,-curShape.hl*0.82);board.localToWorld(tipV);
    tr.hist.unshift([tipV.x,tipV.y,tipV.z]);if(tr.hist.length>TN)tr.hist.pop();
    for(let i=0;i<TN;i++){const p=tr.hist[Math.min(i,tr.hist.length-1)],j=i*6,f=Math.pow(1-i/TN,1.6)*inten;
      tr.pos[j]=p[0];tr.pos[j+1]=p[1]-0.02;tr.pos[j+2]=p[2];tr.pos[j+3]=p[0];tr.pos[j+4]=p[1]+0.16;tr.pos[j+5]=p[2];
      for(let q=0;q<2;q++){tr.col[j+q*3]=trailCol.r*f;tr.col[j+q*3+1]=trailCol.g*f;tr.col[j+q*3+2]=trailCol.b*f}}
    tr.geo.attributes.position.needsUpdate=true;tr.geo.attributes.color.needsUpdate=true;
  });
}
buildBoard();

const shadow=new THREE.Mesh(new THREE.CircleGeometry(1.15,20).rotateX(-Math.PI/2),new THREE.MeshBasicMaterial({color:0x000000,transparent:true,opacity:0.3,depthWrite:false}));
scene.add(shadow);
const beam=new THREE.Mesh(new THREE.CylinderGeometry(0.6,0.6,70,12,1,true),new THREE.MeshBasicMaterial({color:0xff6a1a,transparent:true,opacity:0.16,depthWrite:false}));scene.add(beam);
const beam2=beam.clone();beam2.material=beam.material.clone();beam2.material.opacity*=0.45;beam2.scale.set(0.6,1,0.6);beam2.visible=false;beam.parent?beam.parent.add(beam2):scene.add(beam2);

// ---------- particles
const PN=1600,pPos=new Float32Array(PN*3),pCol=new Float32Array(PN*3),pVel=new Float32Array(PN*3),pLife=new Float32Array(PN),pGrav=new Float32Array(PN),pFloor=new Float32Array(PN);
for(let i=0;i<PN;i++)pPos[i*3+1]=-50;
// Particles are thin, tumbling slivers (cut grass, leaves, splinters), not square points.
const pAng=new Float32Array(PN*3),pSpin=new Float32Array(PN*3);
const pMesh=new THREE.InstancedMesh((()=>{const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute([-0.018,-0.08,0, 0.018,-0.08,0, 0.006,0.02,0.012, -0.018,-0.08,0, 0.006,0.02,0.012, -0.004,0.02,0.012, -0.004,0.02,0.012, 0.006,0.02,0.012, 0.0,0.09,0.03],3));
  g.computeVertexNormals();return g})(),new THREE.MeshLambertMaterial({side:THREE.DoubleSide,emissive:0x101808}),PN);
pMesh.frustumCulled=false;pMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);scene.add(pMesh);
{const z=new THREE.Matrix4().makeScale(0,0,0);for(let i=0;i<PN;i++){pMesh.setMatrixAt(i,z);pMesh.setColorAt(i,tmpC.setRGB(0.4,0.6,0.2))}}
let pHead=0;
function spawn(x,y,z,vx,vy,vz,r,g,b,gr=11){const i=pHead;pSpin[i*3]=(Math.random()-0.5)*24;pSpin[i*3+1]=(Math.random()-0.5)*24;pSpin[i*3+2]=(Math.random()-0.5)*24;pAng[i*3]=Math.random()*6.3;pAng[i*3+1]=Math.random()*6.3;pMesh.setColorAt(i,tmpP.setRGB(r,g,b));pMesh.instanceColor.needsUpdate=true;pFloor[i]=hAt(x,z);y+=pFloor[i];pGrav[i]=gr;pHead=(pHead+1)%PN;pPos[i*3]=x;pPos[i*3+1]=y;pPos[i*3+2]=z;pVel[i*3]=vx;pVel[i*3+1]=vy;pVel[i*3+2]=vz;pCol[i*3]=r;pCol[i*3+1]=g;pCol[i*3+2]=b;pLife[i]=0.7+Math.random()*0.9}
function burst(x,y,z,n,hex,spread,carry){tmpC.setHex(hex);for(let k=0;k<n;k++){const v=0.75+Math.random()*0.5;
  spawn(x+(Math.random()-0.5)*spread,y+Math.random()*spread*0.6,z+(Math.random()-0.5)*spread,(Math.random()-0.5)*7+P.vx*carry,1.5+Math.random()*5,(Math.random()-0.5)*7+P.vz*carry,tmpC.r*v,tmpC.g*v,tmpC.b*v)}}
const flashes=[];
function spawnFlash(x,y,z,size){
  let f=flashes.find(q=>q.life<=0);
  if(!f){if(flashes.length>=8)return;const m=new THREE.Mesh(new THREE.CircleGeometry(1,32).rotateX(-Math.PI/2),new THREE.MeshBasicMaterial({transparent:true,blending:THREE.AdditiveBlending,depthWrite:false,side:THREE.DoubleSide}));scene.add(m);f={m,life:0};flashes.push(f)}
  f.m.material.color.setHex(cfg.blade);f.m.position.set(x,y+hAt(x,z),z);f.size=size;f.life=0.4;f.m.visible=true;
}
function updateFlashes(dt){for(const f of flashes){if(f.life<=0)continue;f.life-=dt;const k=1-f.life/0.4;f.m.scale.setScalar(0.4+k*f.size);f.m.material.opacity=Math.max(0,0.95*(1-k));if(f.life<=0)f.m.visible=false}}
const tmpP=new THREE.Color(),_pq=new THREE.Quaternion(),_pe=new THREE.Euler(),_pv=new THREE.Vector3(),_ps=new THREE.Vector3(),_pm=new THREE.Matrix4();
const burnHot=new THREE.Color(1,0.62,0.12),burnChar=new THREE.Color(0.13,0.09,0.06);
function updateParticles(dt){
  for(let i=0;i<PN;i++){if(pLife[i]<=0)continue;pLife[i]-=dt;const j=i*3;
    pVel[j+1]-=pGrav[i]*dt;const drag=Math.exp(-0.8*dt);pVel[j]*=drag;pVel[j+2]*=drag;
    pPos[j]+=pVel[j]*dt;pPos[j+1]+=pVel[j+1]*dt;pPos[j+2]+=pVel[j+2]*dt;
    const ground=pPos[j+1]<pFloor[i]+0.03;
    if(ground){pPos[j+1]=pFloor[i]+0.03;pVel[j]*=0.4;pVel[j+2]*=0.4;pVel[j+1]=0}
    else{pAng[j]+=pSpin[j]*dt;pAng[j+1]+=pSpin[j+1]*dt;pAng[j+2]+=pSpin[j+2]*dt}
    // shrink away at the end of life
    const sc=pLife[i]<=0?0:Math.min(1,pLife[i]*4);
    _pq.setFromEuler(_pe.set(ground?Math.PI/2:pAng[j],pAng[j+1],ground?0:pAng[j+2]));
    pMesh.setMatrixAt(i,_pm.compose(_pv.set(pPos[j],pPos[j+1],pPos[j+2]),_pq,_ps.setScalar(sc)))}
  pMesh.instanceMatrix.needsUpdate=true;
}

// ---------- sound
// Recorded CC0 sounds (Kenney, Freesound) played with Howler.js: see audio/sfx.js and public/sfx/CREDITS.txt.
let muted=store.get('hk-muted')==='1',music=store.get('hk-music')!=='0';
function initAudio(){sfxInit();sfxMute(muted)}
function audioFrame(on,sp,boosting,grounded,mow,laserOn,laserActive,dt){sfxLoops(on,sp,boosting,grounded,mow,laserOn,laserActive,dt)}
// grass being cut: short swishes, a little higher and louder the more is cut
function snip(v){sfx('cut',Math.min(0.8,v*2.2),0.95+Math.random()*0.15,55)}
function whoosh(v=0.25){sfx('jump',Math.min(1,v*3))}

// ---------- controls
const keys={};let jumpQ=false;
window.addEventListener('keydown',e=>{if(e.target&&e.target.tagName==='INPUT')return;keys[e.code]=true;
  if((e.code==='KeyV'||e.code==='KeyC')&&!e.repeat&&(state==='race'||state==='free'||state==='countdown'||state==='rec'))toggleView();
  if(!e.repeat&&e.code==='KeyE')capAction();
  if(capOpen){if(e.code==='KeyA'||e.code==='ArrowLeft')stepCap(-1);else if(e.code==='KeyD'||e.code==='ArrowRight')stepCap(1);else if(e.code==='Enter'&&!e.repeat){e.preventDefault();loadCap()}else if(e.code==='Escape')closeCap()}
  if(e.code==='KeyF'&&!e.repeat){showFps=!showFps;store.set('hk-fps',showFps?'1':'0')}
  if(state==='rec'&&!e.repeat){if(e.code==='KeyR')recRing();else if(e.code==='KeyG')recSplit();else if(e.code==='KeyZ')recUndo()}
  if(['Space','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.code))e.preventDefault()});
// Space (or the jump button): hold to press down, let go to jump; a quick tap is a plain jump
window.addEventListener('keyup',e=>{if(e.code==='Space'&&keys.Space)jumpQ=true;keys[e.code]=false});
window.addEventListener('blur',()=>{for(const k in keys)keys[k]=false});
const touch={id:null,ox:0,oy:0,x:0,y:0,boost:false,press:false};
const zone=$('stickZone'),sBase=$('stickBase'),sKnob=$('stickKnob');
zone.addEventListener('pointerdown',e=>{touch.id=e.pointerId;const r=zone.getBoundingClientRect();touch.ox=e.clientX;touch.oy=e.clientY;touch.x=touch.y=0;
  try{zone.setPointerCapture(e.pointerId)}catch(_){}
  sBase.style.left=(e.clientX-r.left)+'px';sBase.style.top=(e.clientY-r.top)+'px';sKnob.style.left=sBase.style.left;sKnob.style.top=sBase.style.top;
  sBase.style.opacity=sKnob.style.opacity=1;$('tHint').style.display='none';e.preventDefault()});
zone.addEventListener('pointermove',e=>{if(e.pointerId!==touch.id)return;const r=zone.getBoundingClientRect();
  let dx=(e.clientX-touch.ox)/55,dy=(e.clientY-touch.oy)/55;const m=Math.hypot(dx,dy);if(m>1){dx/=m;dy/=m}touch.x=dx;touch.y=dy;
  sKnob.style.left=(touch.ox-r.left+dx*55)+'px';sKnob.style.top=(touch.oy-r.top+dy*55)+'px'});
const endStick=e=>{if(e.pointerId!==touch.id)return;touch.id=null;touch.x=touch.y=0;sBase.style.opacity=sKnob.style.opacity=0};
zone.addEventListener('pointerup',endStick);zone.addEventListener('pointercancel',endStick);
const tB=$('tBoost'),tJ=$('tJump');
tB.addEventListener('pointerdown',e=>{touch.boost=true;tB.classList.add('down');try{tB.setPointerCapture(e.pointerId)}catch(_){}e.preventDefault()});
const bUp=()=>{touch.boost=false;tB.classList.remove('down')};tB.addEventListener('pointerup',bUp);tB.addEventListener('pointercancel',bUp);
tJ.addEventListener('pointerdown',e=>{touch.press=true;tJ.classList.add('down');try{tJ.setPointerCapture(e.pointerId)}catch(_){}e.preventDefault()});
const jUp=go=>{if(touch.press&&go)jumpQ=true;touch.press=false;tJ.classList.remove('down')};tJ.addEventListener('pointerup',()=>jUp(true));tJ.addEventListener('pointercancel',()=>jUp(false));
$('tSow').addEventListener('pointerdown',e=>{capAction();e.preventDefault()});$('capLoad').onclick=()=>{if(capOpen)loadCap()};
const isTouch=()=>window.matchMedia('(pointer:coarse)').matches||('ontouchstart' in window);
function readInput(){
  if(benchDrive)return benchDrive();
  let thr=0,steer=0;
  if(keys.KeyW||keys.ArrowUp)thr+=1;if(keys.KeyS||keys.ArrowDown)thr-=1;
  if(keys.KeyA||keys.ArrowLeft)steer-=1;if(keys.KeyD||keys.ArrowRight)steer+=1;
  if(touch.id!==null){const dz=v=>Math.abs(v)<0.12?0:v;thr+=-dz(touch.y)*1.15;steer+=dz(touch.x)}
  const j=jumpQ;jumpQ=false;
  if(capStop>0)return{thr:-1,steer:clamp(steer,-1,1),boost:false,jump:false,press:false};
  return{thr:clamp(thr,-1,1),steer:clamp(steer,-1,1),boost:!!(keys.ShiftLeft||keys.ShiftRight||touch.boost),jump:j,press:!!(keys.Space||touch.press)};
}
const NOINPUT={thr:0,steer:0,boost:false,jump:false,press:false};

// ---------- the player
const P={x:0,z:0,y:HOVER,vx:0,vz:0,vy:0,h:0,boost:1,grounded:true,steerS:0,accS:0,gy:0,q:new THREE.Quaternion(),landed:0,jumped:false,impact:0};
let shake=0,camH=0,camSp=0,camAir=0,camSlope=0,camPress=0,camLX=0,camLZ=1,camY=0,camVY=0,camOff=2.5,fovV=0;
// The field of view glides to its target like a heavy lens (critically damped, at most 9 degrees a second),
// so a boost or a bump never makes the picture pump.
function glideFov(target,dt,w=1.6){
  if(Math.abs(fovNow-target)>35){fovNow=target;fovV=0}   // another camera (menu, garage): no glide
  fovV+=((target-fovNow)*w*w-2*w*fovV)*dt;fovV=clamp(fovV,-9,9);fovNow+=fovV*dt;
  if(Math.abs(camera.fov-fovNow)>0.005){camera.fov=fovNow;camera.updateProjectionMatrix()}
}
const calmMotion=window.matchMedia('(prefers-reduced-motion: reduce)');
// Flow, 0..1: grows with pumping, soft landings, tricks, rings and mowing at speed, fades slowly, and is
// lost in hard landings, knocks and bails. It drives the music, the life in the wake and a little of the camera;
// it never changes the physics.
let boostEmpty=false,flow=0,pressT=0,pumpHints=+(store.get('hk-pump-hints')||0),pumpHintT=0,flyT=0;
const addFlow=v=>{flow=clamp(flow+v,0,1)};
const life=new Life(scene,IS_PHONE);
function placePlayer(){
  const s=W.start,t=W.route[0];
  Object.assign(P,{x:s.x,z:s.z,y:HOVER,vx:0,vz:0,vy:0,h:(typeof s.h==='number'?s.h:Math.atan2(t.x-s.x,t.z-s.z)),boost:1,grounded:true,steerS:0,accS:0});
  P.gy=hAt(P.x,P.z);P.y=P.gy+HOVER;P.q.setFromAxisAngle(new THREE.Vector3(0,1,0),P.h);
  standAt=null;Phys.placeBoard(P.x,P.z,P.h,curShape,P.gy);safePos={x:P.x,z:P.z,h:P.h};stuckT=0;backOnFoot();
  camH=P.h;camLX=Math.sin(P.h);camLZ=Math.cos(P.h);camY=P.y;camVY=0;camOff=3;camera.position.set(P.x-Math.sin(P.h)*7,P.y+3,P.z-Math.cos(P.h)*7);
  trails.forEach(t=>t.hist.length=0);
  boostEmpty=false;P.boostK=P.bst=0;flow=0;pressT=0;camSp=camAir=camSlope=camPress=0;life.clear();
}
function bump(v){if(v<2)return;shake=Math.min(0.6,shake+v*0.03);sfx('land',Math.min(1,v*0.09),0.9+Math.random()*0.2,80)}
let standAt=null;   // where the rider stands: held to the spot, also on a slope
function physics(dt,inp){
  // An empty boost stays off until it is worth using again: let go and have 15 %, or keep holding until it is
  // half full. The strength (boostK) fades in and out, and the motor, view and sound all follow it.
  if(P.boost<=0.02)boostEmpty=true;else if(boostEmpty&&(P.boost>=0.5||(!inp.boost&&P.boost>=0.15)))boostEmpty=false;
  const boosting=inp.boost&&!boostEmpty&&inp.thr>=0;
  P.boostK=clamp((P.boostK||0)+(boosting?dt/0.25:-dt/0.7),0,1);if(inp.thr<0)P.boostK=0;
  const bk=P.boostK*P.boostK*(3-2*P.boostK);
  const E=EDGES[cfg.edge];
  if(boosting)P.boost=Math.max(0,P.boost-0.34*dt);else P.boost=Math.min(1,P.boost+0.05*dt);
  // cut what the board reaches before the physics stops it
  if(checkCuts(dt))Phys.setPlanarVel(P.vx,P.vz);
  // Getting going: run with the board in the hand, drop it and jump on (board/mount.js)
  const spNow=Math.hypot(P.vx,P.vz),fwdNow=P.vx*Math.sin(P.h)+P.vz*Math.cos(P.h);
  const go=mount.step(dt,inp,{grounded:P.grounded,sp:spNow,fwd:fwdNow,stop:!!W.eco}),riding=mount.state==='ride';
  if(go.still&&P.grounded){const k=Math.exp(-70*dt);P.vx*=k;P.vz*=k;if(spNow<0.5){if(!standAt)standAt={x:P.x,z:P.z};P.vx=P.vz=0;Phys.holdAt(standAt.x,standAt.z)}else Phys.setPlanarVel(P.vx,P.vz)}else standAt=null;   // standing: the board is in the hand and slides nowhere
  if(go.event==='step')sfx('land',0.1+0.02*Math.min(5,spNow),1.7);
  else if(go.event==='drop')sfx('jump',0.3,0.8);
  else if(go.event==='land'){mountLand=5;sfx('land',0.4,1.15);W.grass.gust(P.x,P.z,0.5)}
  P.thr=inp.thr;P.brake=inp.thr<0&&spNow>1;
  // Recovery: remember safe spots; if the board lies on its side, or is stuck against an obstacle
  // while you throttle, put it back on the last safe spot.
  {const upY=1-2*(P.q.x*P.q.x+P.q.z*P.q.z);
    safeT-=dt;if(safeT<=0&&P.grounded&&upY>0.9&&spNow>2){safeT=0.4;let free=true;nearObs(P.x,P.z,2.5,o=>{if(o.t!=='bed'&&o.h&&(!o.ref||o.ref.alive)&&obsOverlap(o,P.x-1.5,P.x+1.5,P.z-1.5,P.z+1.5,0))free=false});if(free)safePos={x:P.x,z:P.z,h:P.h}}
    const stuck=inp.thr!==0&&spNow<0.4&&P.impact>0.2;
    // lying on its side only counts at the ground: in the air a flip is meant to turn the board over
    const lying=upY<0.45&&P.y-P.gy<0.8;
    stuckT=lying?stuckT+dt:stuck?stuckT+dt*0.5:Math.max(0,stuckT-dt);
    if(lying&&stuckT>0.6){stuckT=0;startBail('tipped')}
    else if(stuckT>1.2&&safePos){stuckT=0;backOnFoot();Phys.placeBoard(safePos.x,safePos.z,safePos.h,curShape,hAt(safePos.x,safePos.z));toast('Tillbaka på banan')}}
  // stiff springs need short steps: split long frames (low frame rate) into substeps
  if(inp.press)pressT+=dt;const charge=Math.min(1,Math.max(0,pressT-0.12)/0.5);if(!inp.press)pressT=0;
  const n=dt>0.019?2:1;let landed=0,landN=0,jumped=false,impact=0;
  for(let k=0;k<n;k++){
    Phys.stepBoard(dt/n,{thr:go.thr,steer:inp.steer,flip:!P.grounded&&airT&&airT.armed?inp.thr:0,jump:inp.jump&&k===0&&riding,charge,press:!!inp.press&&riding,boost:riding?bk:0,top:curShape.top,bTop:E.bTop,bAcc:E.bAcc,turn:curShape.turn,canCut,runDv:go.dv/n,onFoot:!riding},P);
    if(P.landed>landed)landN=P.landN;landed=Math.max(landed,P.landed);jumped=jumped||P.jumped;impact=Math.max(impact,P.impact);
    if(P.cuts.length){for(const o of P.cuts)cutObstacle(o);Phys.setPlanarVel(P.vx,P.vz)}
  }
  P.landed=landed;P.jumped=jumped;P.impact=impact;P.press=!!inp.press;
  addFlow((spNow<5?-0.3:-0.045)*dt+Math.max(0,P.pump||0)*dt*0.1);
  if(impact>3)addFlow(-impact*0.04);
  // Landing: how well the fall ran along the slope (1 = straight along it, 0 = flat into it).
  // Real air time and a good match give speed back; a hard slap breaks the flow.
  let soft=0;
  if(landed>2.5&&airT&&airT.t>0.35){
    soft=clamp(1-landN/landed,0,1);const s0=Math.hypot(P.vx,P.vz);
    if(soft>0.4&&s0>4){const dv=s0<42?soft*Math.min(3.5,landed*0.35):0,k=(s0+dv)/s0;P.vx*=k;P.vz*=k;Phys.setPlanarVel(P.vx,P.vz);
      addFlow(0.12+0.18*soft);W.grass.gust(P.x,P.z,0.5+0.6*soft);sfx('jump',0.35,0.75);if(soft>0.6)toast('Mjuk landning!')}
    else if(landed>8)addFlow(-0.25);
  }
  // teach pumping on the first real downhill (a few times at most)
  if(pumpHints<3&&state==='free'&&P.grounded&&!inp.press&&spNow>6&&P.vy<-0.9){pumpHintT+=dt;if(pumpHintT>0.8){pumpHintT=-60;pumpHints++;store.set('hk-pump-hints',String(pumpHints));toast(isTouch()?'Håll in Hopp i nedförsbacken, släpp på krönet':'Håll in mellanslag i nedförsbacken, släpp på krönet',true)}}
  // Map edge: past it, a spring pushes the board back in and damps its outward speed (no hard wall)
  {const over=(v,lo,hi)=>v<lo?v-lo:v>hi?v-hi:0,ox=over(P.x,W.minX,W.maxX),oz=over(P.z,W.minZ,W.maxZ);
    if(ox||oz){let vx=P.vx,vz=P.vz;const k=dt*6;
      if(ox&&vx*ox>0)vx-=vx*Math.min(1,k);if(oz&&vz*oz>0)vz-=vz*Math.min(1,k);vx-=ox*dt*9;vz-=oz*dt*9;
      Phys.setPlanarVel(vx,vz);P.vx=vx;P.vz=vz;if(!edgeTold){edgeTold=true;toast('Kartans kant')}}else if(edgeTold&&Math.abs(ox)+Math.abs(oz)===0&&P.x>W.minX+10&&P.x<W.maxX-10&&P.z>W.minZ+10&&P.z<W.maxZ-10)edgeTold=false}
  // Safety net: under the ground (fell through the terrain) or past the map edge, put the board back
  {const gH=hAt(P.x,P.z),out=P.x<W.minX-60||P.x>W.maxX+60||P.z<W.minZ-60||P.z>W.maxZ+60;
    if(P.y<gH-3||out||!isFinite(P.y)){console.warn('hoverklipp: board rescued',{x:+P.x.toFixed(1),y:+P.y.toFixed(1),z:+P.z.toFixed(1),ground:+gH.toFixed(1),place:W.label});
      const sp=safePos||{x:W.start.x,z:W.start.z,h:P.h};Phys.placeBoard(sp.x,sp.z,sp.h,curShape,hAt(sp.x,sp.z));stuckT=0;backOnFoot();airT=null;toast('Tillbaka på banan')}}
  if(impact>GT.knock&&!bail)startBail('knock '+impact.toFixed(1)+' '+(P.hitKinds||[]).join(','));   // a hard knock (over 11 m/s lost at once) throws you off
  // tricks: integrate rotation while airborne, judge the landing
  // flips only after the throttle has been released once in the air, so holding W over a ramp does not flip you
  if(!P.grounded){if(!airT)airT={yaw:0,pitch:0,t:0,armed:false};if(inp.thr===0)airT.armed=true;airT.yaw+=P.wy*dt;airT.pitch+=P.wr*dt;airT.t+=dt}
  else if(airT){landTrick(airT);airT=null}
  if(import.meta.env.DEV)window.__air=airT&&{...airT,g:P.grounded,thr:inp.thr};
  P.bst=bk;
  let acc=0;if(inp.thr>0)acc=17*inp.thr;else if(inp.thr<0)acc=28*inp.thr;acc+=E.bAcc*bk;
  P.steerS+=(inp.steer-P.steerS)*Math.min(1,8*dt);P.accS+=(acc-P.accS)*Math.min(1,5*dt);
  if(P.jumped)whoosh(0.22);
  if(P.landed>1.5)bump(P.landed*0.6*(1-0.8*soft));
  if(P.impact>2)bump(P.impact);
}
let lastToast=0;
function cutObstacle(o){
  const ref=o.ref,k=1-(1-LOSS[o.kind])*GT.cutLoss;ref.alive=false;if(ref.eco)W.eco.remove(ref.eco);
  P.vx*=k;P.vz*=k;W.cut[o.kind]++;P.boost=Math.min(1,P.boost+(o.kind==='big'?0.12:0.05));cutFlash=1.6;
  if(cfg.edge==='laser'){burst(P.x,0.5,P.z,22,0xffa040,0.6,0.5);for(let k=0;k<14;k++)spawn(P.x+(Math.random()-0.5)*1.5,0.5,P.z+(Math.random()-0.5)*1.5,(Math.random()-0.5),1+Math.random()*1.5,(Math.random()-0.5),1,0.45+Math.random()*0.35,0.08,-1.5);spawnFlash(P.x+P.vx*0.03,o.kind==='big'||o.kind==='small'?0.45:0.6,P.z+P.vz*0.03,o.kind==='big'?2.4:1.7);sfx('laser_cut',0.55,1+Math.random()*0.25,60);0}
  if(o.kind==='fence'){
    setFence(ref.i);W.fenceMesh.instanceMatrix.needsUpdate=true;Phys.removeObstacle(o);
    Phys.spawnDebris(world,M.fence,ref.cx,ref.y+0.6,ref.cz,4,[0.12,0.9,Math.min(0.6,ref.len/3)],P.vx,P.vz);
    burst(ref.cx,0.6,ref.cz,30,0xece7dc,1,0.5);sfx('plank',0.8);sfx('snap',0.5,1.2);shake=Math.min(0.6,shake+0.15);
  }else if(o.kind==='hedge'){
    W.hedgeM+=ref.len;setHedge(ref.i);W.hedgeMesh.instanceMatrix.needsUpdate=true;Phys.removeObstacle(o);
    Phys.spawnDebris(world,M.hedge,ref.cx,ref.y+0.7,ref.cz,5,[0.45,0.4,0.45],P.vx,P.vz);
    burst(ref.cx,0.6,ref.cz,34,0x2e6a2a,1,0.45);sfx('bush',0.75,0.95,60);shake=Math.min(0.6,shake+0.12);
  }else if(o.kind==='bush'){
    setBush(ref.i);W.bushMesh.instanceMatrix.needsUpdate=true;Phys.removeObstacle(o);
    Phys.spawnDebris(world,M.hedge,ref.x,ref.y+ref.r*0.6,ref.z,4,[0.4*ref.r,0.35*ref.r,0.4*ref.r],P.vx,P.vz);
    burst(ref.x,ref.r*0.6,ref.z,40,0x4a8a3a,ref.r,0.45);sfx('bush',0.85,1.05,60);shake=Math.min(0.6,shake+0.1);
  }else{
    if(!ref.eco){setTree(ref.i);W.spMesh[ref.sp].tr.instanceMatrix.needsUpdate=true;W.spMesh[ref.sp].cr.instanceMatrix.needsUpdate=true}Phys.removeObstacle(o);
    burst(ref.x,0.5,ref.z,34,0xc59a63,0.5,0.35);burst(ref.x,1.4,ref.z,14,0x6b4a2f,0.4,0.3);
    sfx('snap',0.9,o.kind==='big'?0.8:1);sfx('wood_hit',0.9,o.kind==='big'?0.75:1);if(o.kind==='big')sfx('tree_fall',0.8);shake=Math.min(0.9,shake+(o.kind==='big'?0.5:0.3));
    spawnFall(ref);
    const now=performance.now();if(now-lastToast>900){lastToast=now;toast(o.kind==='big'?'Timmer! Stort träd fällt':'Litet träd fällt')}
  }
}
// ---------- bails (falling off, Tony Hawk style)
// Only really bad landings (board over 60° off or upside down), half-finished flips and hard
// crashes into solid things make you fall. The rider tumbles off with the momentum, the board
// slides on, and after a couple of seconds you are put back on the last safe spot.
let bail=null;
// The rider becomes a ragdoll: Rapier bodies for pelvis, belly, chest, head, upper and lower arms and legs,
// joined with ball joints and limited hinges (elbows, knees). Each frame the bones copy the bodies.
const _gM=new THREE.Matrix4(),_gM2=new THREE.Matrix4(),_gV=new THREE.Vector3(),_gQ=new THREE.Quaternion(),_gS=new THREE.Vector3(1,1,1);
function ragLinks(){const b=RIDER.bones;return[
  // key, bone, parent key, capsule length, radius, centre offset along the bone's y, mass
  ['pelvis',b.hips,null,0.3,0.13,0,11],['belly',b.spine,'pelvis',0.26,0.12,0.12,9],['chest',b.chest,'belly',0.34,0.14,0.14,12],['head',b.neck,'chest',0.36,0.17,0.14,5],
  ['uarmL',b.armL.sh,'chest',0.3,0.055,-0.15,2.2],['farmL',b.armL.el,'uarmL',0.34,0.05,-0.16,1.6],['uarmR',b.armR.sh,'chest',0.3,0.055,-0.15,2.2],['farmR',b.armR.el,'uarmR',0.34,0.05,-0.16,1.6],
  ['thighL',b.legL.th,'pelvis',0.45,0.075,-0.225,7],['shinL',b.legL.kn,'thighL',0.5,0.065,-0.24,4],['thighR',b.legR.th,'pelvis',0.45,0.075,-0.225,7],['shinR',b.legR.kn,'thighR',0.5,0.065,-0.24,4]]}
function startBail(why=''){
  if(import.meta.env.DEV)window.__lastBail=why;
  if(bail||!(state==='race'||state==='free'||state==='rec'))return;
  board.updateMatrixWorld(true);
  const links=ragLinks(),parts=[],joints=[];
  for(const[key,bone,par,len,r,off,mass]of links){bone.getWorldPosition(_gV);bone.getWorldQuaternion(_gQ);
    parts.push({key,p:{x:_gV.x,y:_gV.y,z:_gV.z},q:{x:_gQ.x,y:_gQ.y,z:_gQ.z,w:_gQ.w},len,r,off,mass});
    if(par){const p=bone.position,j={a:par,b:key,anchorA:{x:p.x,y:p.y,z:p.z},anchorB:{x:0,y:0,z:0}};
      if(key.startsWith('farm'))j.hinge={axis:{x:1,y:0,z:0},min:-2.5,max:0.05};
      if(key.startsWith('shin'))j.hinge={axis:{x:1,y:0,z:0},min:-0.05,max:2.6};
      joints.push(j)}}
  // fly off with the board's momentum, a little up, tumbling
  const vel={x:P.vx*0.9,y:Math.max(1.5,(P.vy||0)+2.2),z:P.vz*0.9},spin={x:(Math.random()-0.5)*6,y:(Math.random()-0.5)*4,z:(Math.random()-0.5)*6};
  Phys.spawnRagdoll(parts,joints,vel,spin);
  scene.attach(RIDER.root);RIDER.root.position.set(0,0,0);RIDER.root.quaternion.identity();
  bail={t:0,links,pos:new THREE.Vector3(parts[0].p.x,parts[0].p.y,parts[0].p.z),lastHit:0};
  airT=null;mount.set('ride');flow=0;P.boost=Math.max(0,P.boost-0.3);
  shake=Math.min(0.9,shake+0.6);sfx('crash',0.9);sfx('body_fall',0.85);toast('Krasch!',true);
}
function updateBail(dt){
  const b=bail;b.t+=dt;const pose=Phys.ragdollPose();if(!pose){endBail();return}
  // world matrix of each part, then each bone's local transform relative to its parent part
  const W2={};for(const[key,bone,par]of b.links){const q=pose[key];_gV.set(q.p.x,q.p.y,q.p.z);_gQ.set(q.q.x,q.q.y,q.q.z,q.q.w);
    const m=new THREE.Matrix4().compose(_gV,_gQ,_gS);W2[key]=m;
    if(!par){bone.position.copy(_gV);bone.quaternion.copy(_gQ);continue}
    _gM.copy(W2[par]).invert().multiply(m);_gM.decompose(bone.position,bone.quaternion,_gV.set(1,1,1))}
  const pp=pose.pelvis.p;b.pos.set(pp.x,pp.y,pp.z);
  // thuds when the body hits the ground hard
  const spd=Phys.ragdollSpeed();if(b.prevSp!==undefined&&b.prevSp-spd>3.5&&b.t-b.lastHit>0.25){b.lastHit=b.t;bump((b.prevSp-spd)*1.2)}b.prevSp=spd;
  if(b.t>4||(b.t>2.2&&spd<0.6))endBail();
}
function endBail(){
  Phys.removeRagdoll();
  rider.add(RIDER.root);RIDER.root.position.set(0,0,0);RIDER.root.quaternion.setFromAxisAngle(new THREE.Vector3(0,1,0),-Math.PI/2);
  const B2=RIDER.bones;B2.spine.position.set(0,0.08,0);B2.chest.position.set(0,0.24,0);B2.neck.position.set(0,0.32,0);
  for(const[side,a2]of[[1,B2.armL],[-1,B2.armR]]){a2.sh.position.set(side*0.26,0.24,0);a2.el.position.set(0,-0.3,0)}
  for(const[side,l]of[[1,B2.legL],[-1,B2.legR]]){l.th.position.set(side*0.11,-0.06,0);l.kn.position.set(0,-0.45,0)}
  for(const k of['spine','chest','neck'])B2[k].quaternion.identity();
  const sp=safePos||{x:P.x,z:P.z,h:P.h};Phys.placeBoard(sp.x,sp.z,sp.h,curShape,hAt(sp.x,sp.z));camH=sp.h;bail=null;backOnFoot();
}

// ---------- tricks
// Spins (around the vertical) count in 180s, flips (around the board's side axis) in full turns.
// A clean landing - board upright and riding along its length - gives points and boost.
let airT=null;
function landTrick(a){
  const spins=Math.round(Math.abs(a.yaw)/Math.PI),flips=Math.round(a.pitch/(Math.PI*2));
  const flipOk=Math.abs(a.pitch-flips*Math.PI*2)<1.1;
  {const up0=1-2*(P.q.x*P.q.x+P.q.z*P.q.z);if(up0<GT.landTilt||Math.abs(a.pitch-flips*Math.PI*2)>1.7){startBail('landing up='+up0.toFixed(2)+' pitch='+a.pitch.toFixed(2));return}}
  if(!spins&&!flips){if(a.t>1.4){W.trickPts=(W.trickPts||0)+Math.round(a.t*40);toast('Stor luft! +'+Math.round(a.t*40))}return}
  const upY=1-2*(P.q.x*P.q.x+P.q.z*P.q.z),sp=Math.hypot(P.vx,P.vz);
  let off=Math.abs(Math.atan2(Math.sin(Math.atan2(P.vx,P.vz)-P.h),Math.cos(Math.atan2(P.vx,P.vz)-P.h)));
  const aligned=sp<3||off<0.6||off>Math.PI-0.6,clean=flipOk&&upY>0.8&&aligned;
  if(!clean){P.vx*=0.6;P.vz*=0.6;Phys.setPlanarVel(P.vx,P.vz);toast('Snett landat',true);bump(6);return}
  const names=[];
  if(flips)names.push((Math.abs(flips)>1?Math.abs(flips)+'x ':'')+(flips>0?'frontflip':'backflip'));
  if(spins)names.push(String(spins*180));
  if(off>Math.PI/2&&sp>=3)names.push('switch');
  const pts=spins*180+Math.abs(flips)*500+Math.round(a.t*30);
  W.trickPts=(W.trickPts||0)+pts;P.boost=Math.min(1,P.boost+0.12*spins+0.3*Math.abs(flips));
  const nm=names.join(' ');toast(nm.charAt(0).toUpperCase()+nm.slice(1)+'! +'+pts);
  addFlow(0.15+0.1*Math.min(3,spins+2*Math.abs(flips)));
  sfx('ring_seg',0.7,1.1);
}
// Can the board cut this obstacle right now? (called by the physics on contact)
function canCut(o,sp,anyHeight){return !!(o.kind&&o.ref&&o.ref.alive&&sp>=TIER[o.kind]&&(anyHeight||P.y-P.gy-0.08<=o.h+0.3))}
// Decides whether the board cuts through an obstacle it is about to enter. If the speed is too low
// the obstacle stays and Rapier lets the board bounce.
function checkCuts(dt){
  const r=0.72,sp=Math.hypot(P.vx,P.vz),x=P.x+P.vx*dt*1.5,z=P.z+P.vz*dt*1.5,agl=P.y-P.gy;let any=false;
  nearObs(x,z,1.2,o=>{
    if(!o.kind||!o.ref||!o.ref.alive)return;
    if(agl-0.08>o.h)return;
    if(sp<TIER[o.kind])return;
    let hit=false;
    if(o.t==='b')hit=x>o.x0-r&&x<o.x1+r&&z>o.z0-r&&z<o.z1+r;
    else if(o.t==='c'){const dx=x-o.x,dz=z-o.z,rr=o.r+r*0.8;hit=dx*dx+dz*dz<rr*rr}
    else if(o.t==='o'){const dx=x-o.cx,dz=z-o.cz,lx=dx*o.cs-dz*o.sn,lz=dx*o.sn+dz*o.cs;hit=Math.abs(lx)<o.hl+r&&Math.abs(lz)<o.hw+r}
    if(hit){cutObstacle(o);any=true}
  });
  return any;
}
// falling trees: real bodies in Rapier
function spawnFall(t){
  const gy=hAt(t.x,t.z);
  const g=new THREE.Group();g.position.set(t.x,gy+0.32,t.z);
  const spc=t.def||SPECIES[t.sp||0],ts=spc.ts(t.s);
  const tr=new THREE.Mesh(spc.trunk,spc.birch?M.birch:M.trunk);tr.scale.set(ts[0],Math.max(0,ts[1]-0.32),ts[2]);g.add(tr);
  const cm=M.leaf.clone();cm.color.setHex(t.c);const cr=new THREE.Mesh(spc.crown,cm);
  cr.scale.set(...spc.cs(t.s));cr.position.y=spc.cy*t.s-0.32;cr.rotation.y=t.ry;g.add(cr);
  const sp=Math.hypot(P.vx,P.vz)||1,dx=P.vx/sp,dz=P.vz/sp;
  g.traverse(o=>{if(o.isMesh)o.castShadow=true});world.add(g);
  Phys.spawnTree(g,t,dx,dz,sp,(pos,up)=>{
    const L2=3.4*t.s;burst(pos.x+up.x*L2,0.8,pos.z+up.z*L2,50,0x3f7f35,2*t.s,0);sfx('soft_hit',0.9,0.7);
    if(Math.hypot(P.x-pos.x,P.z-pos.z)<30)shake=Math.min(0.9,shake+0.35);
  });
}
function updateFalls(){}

// ---------- the hand in the grass in a deep turn
function handBrush(hp,dt){
  const gy=hAt(hp.x,hp.z),y=Math.max(0.15,hp.y-gy),n=W.grass.press(hp.x,hp.z,0.55,y);
  if(n){for(let q=0;q<Math.min(5,n);q++)spawn(hp.x+(Math.random()-0.5)*0.7,y,hp.z+(Math.random()-0.5)*0.7,(Math.random()-0.5)*2+P.vx*0.2,1+Math.random()*2,(Math.random()-0.5)*2+P.vz*0.2,0.4,0.62,0.18);
    touchT-=dt;if(touchT<=0){touchT=0.22;sfx('bush',0.18,1.35)}}
}

// ---------- cutting grass and flower beds
let cutFlash=0,touchedGrass=false,mowLevel=0;
const cutCol=new THREE.Color();
function mow(dt){
  // the edges cut whatever they pass through fast enough, also when skimming over the grass in the air
  const sp=Math.hypot(P.vx,P.vz),active=sp>=TIER.grass;
  const fx=Math.sin(P.h),fz=Math.cos(P.h),HW=curShape.hw,HL=curShape.hl+0.04,R0=Math.hypot(HW,HL);
  let touched=0,cut=0;
  const agl=P.y-P.gy,eco=W.eco;
  if(agl<1.4){
    // riding, the edges reach down into any grass, also low fell grass and on climbs (where the board measures higher
    // over the ground); in a real jump only what reaches up to the board is cut
    const riding=P.grounded||(!P.trickAir&&agl<1);
    const laser=cfg.edge==='laser',res=W.grass.cut(P.x,P.z,fx,fz,HW,HL,riding?0.12:Math.max(0.12,agl-0.1),0.07,active,laser&&!eco,18);
    touched=res.touched;cut=res.cut;if(eco&&res.cut)eco.dirty=true;
    // the blades do not tell what was sown from what was not
    if(eco&&active&&(riding||agl<0.9))eco.cutPlants(P.x,P.z,fx,fz,HW,HL,sp>=TIER.bush,(q,pl)=>{
      if(pl.kind!=='flower'){burst(q.x,0.5,q.z,30,0x4a8a3a,0.8,0.45);sfx('bush',0.7,1.05,60);W.cut.bush++;return}
      tmpC.set(pl.col);for(let k=0;k<4;k++)spawn(q.x,0.3+Math.random()*0.3,q.z,(Math.random()-0.5)*4+P.vx*0.35,1.5+Math.random()*2.5,(Math.random()-0.5)*4+P.vz*0.35,tmpC.r,tmpC.g,tmpC.b);snip(0.16)});
    // clippings thrown out to the side and back, like a mower's discharge chute
    for(let k=0;k<res.pts.length;k+=4){const x=res.pts[k],z=res.pts[k+1],side=res.pts[k+2],h=Math.min(0.7,res.pts[k+3]);
      for(let q=0;q<5;q++){const v=1.5+Math.random()*5;
        if(laser&&q<2)spawn(x,0.15+Math.random()*h,z,fz*side*v*0.4+P.vx*0.2,0.8+Math.random()*1.5,-fx*side*v*0.4+P.vz*0.2,1,0.45+Math.random()*0.35,0.08,-1.2);
        else spawn(x,0.1+Math.random()*h,z,fz*side*v+P.vx*0.4+(Math.random()-0.5)*2,1.2+Math.random()*3.5,-fx*side*v+P.vz*0.4+(Math.random()-0.5)*2,0.3+Math.random()*0.2,0.55+Math.random()*0.2,0.12+Math.random()*0.08)}}
    // with flow, life comes up where you have been: flowers in the strip, seeds in the air, a butterfly
    if(cut&&flow>0.25&&!eco&&!(W.snowAt&&W.snowAt(P.x,P.z))){
      const lush=W.grass.uniforms.uDry.value<0.5;
      for(let k=0;k<res.pts.length;k+=4){const x=res.pts[k]+(Math.random()-0.5)*0.5,z=res.pts[k+1]+(Math.random()-0.5)*0.5,y=hAt(x,z);
        if(lush&&Math.random()<0.06+flow*0.16)for(let q=0;q<2+Math.random()*3;q++){const u=x+(Math.random()-0.5)*0.7,v=z+(Math.random()-0.5)*0.7;life.flower(u,hAt(u,v),v)}
        if(Math.random()<flow*0.3)life.mote(x,y+0.4,z,P.vx*0.3+(Math.random()-0.5)*3,0.8+Math.random()*1.4,P.vz*0.3+(Math.random()-0.5)*3)}
      flyT-=dt;if(lush&&flow>0.45&&flyT<=0&&res.pts.length){flyT=0.9+Math.random()*1.6;const a=P.h+(Math.random()-0.5)*1.6;life.butterfly(res.pts[0],hAt(res.pts[0],res.pts[1])+0.5,res.pts[1],Math.sin(a)*sp*0.35,Math.cos(a)*sp*0.35)}
    }
    const near=[];nearObs(P.x,P.z,R0,o=>{if(o.t==='bed')near.push(o)});
    for(const b of near){
      if(P.x<b.x0-R0||P.x>b.x1+R0||P.z<b.z0-R0||P.z>b.z1+R0)continue;
      let hit=0;
      for(const fi of b.fl){const f=W.flowers[fi];if(!f.alive||agl-HOVER>f.h-0.3)continue;
        const dx=f.x-P.x,dz=f.z-P.z,al=dx*fx+dz*fz,ac=dx*fz-dz*fx;
        if(Math.abs(al)>HL||Math.abs(ac)>HW)continue;
        if(active){f.alive=false;setFlower(fi);hit++;W.flowersCut++;tmpC.setHex(f.c);
          for(let q=0;q<6;q++)spawn(f.x,f.h,f.z,(Math.random()-0.5)*5+P.vx*0.3,2+Math.random()*3,(Math.random()-0.5)*5+P.vz*0.3,tmpC.r,tmpC.g,tmpC.b)}
      }
      if(hit){W.heads.instanceMatrix.needsUpdate=true;W.stems.instanceMatrix.needsUpdate=true;
        const now=performance.now();if(now-lastToast>1500){lastToast=now;toast('Grannens rabatt!');sfx('ui',0.5,0.8)}}
    }
  }
  touchedGrass=touched>0;
  if(eco)spray(dt,sp,fx,fz,agl);
  if(eco&&eco.sow)sowing(dt,sp,fx,fz,agl);   // the blades in front, the seeds behind
  // riding on snow throws powder
  if(W.snowAt&&sp>5&&agl<1&&W.snowAt(P.x,P.z))for(let q=0;q<Math.min(6,sp*0.25);q++){const side=Math.random()<0.5?1:-1;spawn(P.x-fx*HL+fz*side*HW,0.15,P.z-fz*HL-fx*side*HW,fz*side*(1+Math.random()*3)-P.vx*0.15,1+Math.random()*2.5,-fx*side*(1+Math.random()*3)-P.vz*0.15,0.92,0.95,1,6)}
  if(cut){W.cutArea+=cut*GCELL*GCELL;addFlow(cut*0.0009);P.boost=Math.min(1,P.boost+0.0025*cut);const k=Math.max(0.93,1-0.0008*cut);P.vx*=k;P.vz*=k;Phys.setPlanarVel(P.vx,P.vz);snip(Math.min(0.35,0.06+cut*0.012));cutFlash=Math.max(cutFlash,1);mowLevel=Math.min(1,mowLevel+cut*0.02)}
  // too slow to cut: tall grass drags, in proportion to how much of the board is in it (gentle enough to reach cutting speed)
  else if(touched&&!active&&W.grass.heightAt(P.x,P.z)>0.35){const frac=Math.min(1,touched*GCELL*GCELL/(4*HW*HL)),k=Math.exp(-dt*0.7*frac);P.vx*=k;P.vz*=k;Phys.setPlanarVel(P.vx,P.vz)}
  return active;
}

// ---------- interface
const hud=$('hud'),status=$('status'),stText=$('stText'),touchUI=$('touch'),menu=$('menu'),result=$('result'),garage=$('garage'),big=$('big');
const tracksUI=$('tracks'),detailUI=$('tdetail'),saveUI=$('saveDlg'),recBar=$('recBar');
const fmt=t=>{if(!(t>=0))return'–';const m=Math.floor(t/60),s=t-m*60;return m+':'+(s<10?'0':'')+s.toFixed(1)};
const fmtD=d=>(d>=0?'+':'−')+Math.abs(d).toFixed(1)+' s';
let toastT=0;function toast(msg,long){const el=$('toast');el.textContent=msg;el.style.opacity=1;toastT=long?2.6:1.4}
const setText=(el,html)=>{if(el._v!==html){el._v=html;el.innerHTML=html}};
const mkE=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e};
const ok=v=>typeof v==='number'&&isFinite(v)&&v>0;
// Times from before the pumping physics (2026-12-29) do not compare, so local times got new keys then
// and shared runs count from TIMES_SINCE (net/config.js). Old ones are left where they are, unused.
const BEST_KEY='hk-best2:',RUNS_KEY='hk-runs2';
function bestFor(seed){try{return JSON.parse(store.get(BEST_KEY+seed)||'null')}catch(e){return null}}
let selWorld=store.get('hk-world')||'falt';
// Players from before the grass field have an older place saved: show the field once, then their choice counts again.
if(!store.get('hk-falt')){store.set('hk-falt','1');selWorld='falt';store.set('hk-world','falt')}
const genKey=()=>(($('seed').value||'').trim().toLowerCase()||'mitt kvarter');
function currentKey(){if(selWorld==='falt')return 'falt';if(selWorld==='lek')return 'lekplats';if(selWorld!=='gen'&&allWorlds().some(w=>'osm:'+w.id===selWorld))return selWorld;return genKey()}
function worldName(key){if(key==='falt')return 'Gräsfältet';if(key==='lekplats')return 'Lekplats';if(key&&key.startsWith('osm:')){const w=allWorlds().find(x=>'osm:'+x.id===key);return w?w.name:'Riktig plats'}return(($('seed').value||'').trim()||'Mitt kvarter')}
function renderSeasonPick(){const box=$('seasonPick');box.innerHTML='';box.appendChild(mkE('span','help','Säsong: '));
  for(const[k,n]of[['auto','Efter datum'],['summer','Sommar'],['winter','Vinter']]){const b=mkE('button','pill',n);b.setAttribute('aria-pressed',String(season===k));
    b.onclick=async()=>{season=k;store.set('hk-season',k);renderSeasonPick();if(W&&W.osm){const key=W.seed;W.seed='';await prepareWorld(key)}};box.appendChild(b)}}
function renderWorldPick(){renderSeasonPick();
  const box=$('worldPick');if(!box)return;box.innerHTML='';
  const ws=allWorlds();if(selWorld!=='gen'&&selWorld!=='lek'&&selWorld!=='falt'&&!ws.some(w=>'osm:'+w.id===selWorld)&&Net.loaded)selWorld='gen';
  const add=(key,label)=>{const b=mkE('button','pill',label);b.setAttribute('aria-pressed',String(selWorld===key));b.onclick=()=>{selWorld=key;store.set('hk-world',key);renderWorldPick();showBest();if(state==='menu')prepareWorld(currentKey(),true)};box.appendChild(b)};
  const eco=selWorld==='falt';add('falt','Gräsfältet');add('gen','Genererat kvarter');add('lek','Lekplats');for(const w of ws.slice(0,12))add('osm:'+w.id,w.name);
  const imp=mkE('button','pill','+ Riktig plats');imp.onclick=openImport;box.appendChild(imp);
  $('seedWrap').classList.toggle('hidden',selWorld!=='gen');
  const w=ws.find(x=>'osm:'+x.id===selWorld),st=w&&w.stats||{};
  // the grass field is for free riding: no races, no tracks
  $('bRace').classList.toggle('hidden',eco);$('bTracks').parentElement.classList.toggle('hidden',eco);$('seasonPick').classList.toggle('hidden',eco);$('bFree').classList.toggle('primary',eco);$('ecoInfo').classList.toggle('hidden',!eco);if(eco)renderEcoInfo();
  $('worldInfo').textContent=eco?'Bara gräs, så långt du ser. Få naturen i balans: klipp bort enfalden och så mångfald bakom dig. Stanna för att byta frökapsel i brädan. Ju fler arter som växer tillsammans, desto mer liv, och desto fler arter låser du upp.':selWorld==='lek'?'Gräs och ramper, små som stora, på 900 × 900 m. Ringarna går ett varv över ramperna.':w?('Riktig plats från OpenStreetMap: '+(st.bld||0)+' hus, '+(st.roads||0)+' vägar och stigar, '+((st.hedge||0)+(st.fence||0))+' häckar och staket, '+(st.trees||0)+' träd.'+(w.local?' Finns bara på den här enheten.':'')):'';
}
let ecoArm=false;
function renderEcoInfo(){
  const e=W&&W.eco,s=e?e.stats():null,box=$('ecoInfo');box.innerHTML='';if(!s||!s.plants)return;
  box.appendChild(mkE('p','help','Ditt fält: '+W.eco.balance().toFixed(1).replace('.',',')+' % i balans, '+s.species+' av '+PLANTS.length+' arter, '+s.plants+' växter, '+s.points+' poäng. Livet sprider sig själv på '+s.plots+' av '+s.total+' rutor.'));
  const b=mkE('button','pill',ecoArm?'Tryck igen: allt blir gräs':'Börja om från gräs');b.onclick=async()=>{if(!ecoArm){ecoArm=true;renderEcoInfo();return}ecoArm=false;W.eco.dirty=false;Eco.forget(store);store.set('hk-falt-seed',String(1+Math.floor(Math.random()*1e6)));W.eco.dirty=false;await whileBuilding(buildMeadow);placePlayer();renderEcoInfo()};box.appendChild(b);
}
function showBest(){const s=currentKey();const b=bestFor(s);$('best').textContent=b?('Bästa snabbtävling här: '+fmt(b.time)):''}
const TIERWORD={grass:'högt gräs',bush:'buskar',hedge:'häckar',fence:'staket',small:'små träd',big:'stora träd'};
const TIERDO={grass:'Klipper gräs',bush:'Skär buskar',hedge:'Skär häckar',fence:'Skär staket',small:'Fäller små träd',big:'Fäller allt'};
const TIERCOL={grass:'#2fbf6a',bush:'#8bd12f',hedge:'#e0c21f',fence:'#c58bff',small:'#ff8a1f',big:'#ff3b30'};
let TIERLIST=[];
function refreshTiers(){
  TIER=EDGES[cfg.edge].tiers;
  TIERLIST=Object.entries(TIER).filter(([k,v])=>v<1e8).sort((a,b)=>b[1]-a[1]);
  const spd=$('spd');spd.querySelectorAll('.tick').forEach(n=>n.remove());
  for(const[,v]of TIERLIST){const t=mkE('i','tick');t.style.left=(100*v/SPD_MAX)+'%';spd.appendChild(t)}
  const lad=$('ladder');lad.innerHTML='';
  for(const[k,v]of TIERLIST.slice().reverse()){lad.appendChild(mkE('dt',null,Math.round(v*3.6)+' km/h'));
    lad.appendChild(mkE('dd',null,TIERWORD[k]+(v>24+(curShape?curShape.top:0)?', kräver boost':'')))}
  if(TIER.fence>1e8){lad.appendChild(mkE('dt',null,'Aldrig'));lad.appendChild(mkE('dd',null,'staket och hus'))}
  else{lad.appendChild(mkE('dt',null,'Aldrig'));lad.appendChild(mkE('dd',null,'hus'))}
  document.querySelectorAll('.edgePick').forEach(renderEdgePick);
}
function renderEdgePick(box){
  box.innerHTML='';box.className='edgePick seg';
  for(const[k,e]of Object.entries(EDGES)){
    const b=mkE('button');b.setAttribute('aria-pressed',String(cfg.edge===k));
    b.appendChild(mkE('b',null,e.name));b.appendChild(mkE('span',null,e.desc));
    b.onclick=()=>{if(cfg.edge===k)return;cfg.edge=k;store.set('hk-board',JSON.stringify(cfg));buildBoard();refreshTiers();if(!detailUI.classList.contains('hidden'))renderDetail();sfx(k==='laser'?'laser_cut':'ui',0.5)};
    box.appendChild(b);
  }
}

// ---------- shared courses and leaderboards
// With a Supabase project configured (src/net/config.js) tracks and runs are shared with everyone;
// otherwise they stay on this device. Net.tracks holds the current world's tracks in local metres.
// Net.runs holds each player's best per track and edge: {uid: {t: {trackId: {edge: {total, segs, shape, at}}}}}.
const Net={mode:'local',me:'local',isOwner:false,canWrite:true,tracks:[],runs:{},plays:{},worlds:[],names:{},popular:[],loaded:false,slow:false,err:null,areaKey:null};
const worldCache=new Map();
function cleanWorld(id,d){if(!d||typeof d.name!=='string')return null;return{id,name:d.name.slice(0,40),asset:typeof d.asset==='string'&&/^[0-9a-f]{32}$/.test(d.asset)?d.asset:null,created:typeof d.created==='number'?d.created:0,stats:d.stats&&typeof d.stats==='object'?d.stats:{},author:typeof d.author==='string'?d.author:'',local:!!d.local}}
function localWorlds(){try{const a=JSON.parse(store.get('hk-worlds')||'[]');return(Array.isArray(a)?a:[]).map(w=>cleanWorld(w.id,Object.assign({},w,{local:true}))).filter(Boolean)}catch(e){return[]}}
function allWorlds(){const m=new Map();for(const w of localWorlds())m.set(w.id,w);for(const w of Net.worlds)m.set(w.id,w);return[...m.values()].sort((a,b)=>b.created-a.created)}
async function loadWorldData(id){
  if(worldCache.has(id))return worldCache.get(id);
  try{const s=store.get('hk-wd:'+id);if(s){const d=JSON.parse(s);worldCache.set(id,d);return d}}catch(e){}
  let meta=allWorlds().find(w=>w.id===id);
  if((!meta||!meta.asset)&&Net.db){try{const s=await Net.db.doc('worlds/'+id).get();if(s.exists)meta=cleanWorld(id,s.data())}catch(e){}}
  if(!meta||!meta.asset)return null;
  // shared worlds never change once uploaded: keep them
  try{const d=await cached('blob:'+meta.asset,0,async()=>{const r=await fetch('/_blob/'+meta.asset);if(!r.ok)throw new Error('blob');return r.json()});worldCache.set(id,d);return d}catch(e){return null}
}
function cleanTrack(id,d){
  if(!d||typeof d!=='object')return null;
  const num=v=>typeof v==='number'&&isFinite(v)&&Math.abs(v)<5000;
  if(typeof d.name!=='string'||typeof d.world!=='string'||!Array.isArray(d.rings))return null;
  const rings=d.rings.slice(0,60).filter(p=>p&&num(p.x)&&num(p.z)).map(p=>({x:p.x,z:p.z}));
  if(rings.length<2||!d.start||!num(d.start.x)||!num(d.start.z))return null;
  const splits=(Array.isArray(d.splits)?d.splits:[]).filter(i=>Number.isInteger(i)&&i>=0&&i<rings.length-1).sort((a,b)=>a-b).filter((v,i,a)=>a.indexOf(v)===i);
  const nseg=splits.length+1,names=Array.isArray(d.segNames)?d.segNames:[];
  return{id,name:d.name.slice(0,40),world:d.world.slice(0,60),worldLabel:typeof d.worldLabel==='string'?d.worldLabel.slice(0,60):d.world,
    start:{x:d.start.x,z:d.start.z,h:num(d.start.h)?d.start.h:null},rings,splits,
    segNames:Array.from({length:nseg},(_,i)=>typeof names[i]==='string'&&names[i].trim()?names[i].slice(0,30):'Segment '+(i+1)),
    author:typeof d.author==='string'?d.author:'',created:num(d.created)?d.created:0,len:num(d.len)?d.len:routeLength(rings,d.start)};
}
function segEnds(tr){return[...tr.splits,tr.rings.length-1]}
// geographic frame of a real place: local metres <-> latitude/longitude
function geoFrame(){if(!W||!W.osm||!isFinite(W.lat0))return null;const kx=Math.cos(W.lat0*Math.PI/180)*111320,kz=110540;
  return{toLL:(x,z)=>[+(W.lat0-z/kz).toFixed(7),+(W.lon0+x/kx).toFixed(7)],toXZ:(lat,lon)=>({x:+((lon-W.lon0)*kx).toFixed(2),z:+(-(lat-W.lat0)*kz).toFixed(2)})}}
function worldBox(){const g=geoFrame();if(!g)return null;const[a,b]=g.toLL(W.minX,W.minZ),[c,d]=g.toLL(W.maxX,W.maxZ);return{minLat:Math.min(a,c),maxLat:Math.max(a,c),minLon:Math.min(b,d),maxLon:Math.max(b,d)}}
function rowToTrack(row){
  const g=row.world_key?null:geoFrame(),P2=p=>g?g.toXZ(p[0],p[1]):{x:p[0],z:p[1]},st=P2(row.start);
  const t=cleanTrack(row.id,{name:row.name,world:row.world_key||W.seed,worldLabel:row.place||String(W.label||''),start:{x:st.x,z:st.z,h:row.start[2]},
    rings:(row.rings||[]).map(P2),splits:row.splits||[],segNames:row.seg_names||[],author:row.author||'',created:Date.parse(row.created_at)||0,len:row.len_m});
  if(t)t.kind=row.kind;return t}
function trackToRow(tr,kind){
  const g=geoFrame(),base={name:tr.name.slice(0,40),kind,place:String(W.label||'').slice(0,60),splits:tr.splits,seg_names:tr.segNames,len_m:Math.max(1,Math.round(tr.len))};
  if(!g)return{...base,world_key:String(W.seed).slice(0,60),start:[tr.start.x,tr.start.z,tr.start.h??null],rings:tr.rings.map(p=>[p.x,p.z])};
  const st=g.toLL(tr.start.x,tr.start.z),rings=tr.rings.map(p=>g.toLL(p.x,p.z)),all=[st,...rings];
  return{...base,start:[st[0],st[1],tr.start.h??null],rings,min_lat:Math.min(...all.map(p=>p[0])),max_lat:Math.max(...all.map(p=>p[0])),min_lon:Math.min(...all.map(p=>p[1])),max_lon:Math.max(...all.map(p=>p[1]))}}
// each player's best total and best segments per track and edge, and plays in the last 21 days
function addRun(runs,plays,r,since){
  const u=(runs[r.user_id]||(runs[r.user_id]={t:{}})).t,e=u[r.track_id]||(u[r.track_id]={}),cur=e[r.edge];
  if(!cur)e[r.edge]={total:r.total,segs:[...(r.segs||[])],shape:r.shape,at:Date.parse(r.created_at)||Date.now()};
  else{if(r.total<cur.total){cur.total=r.total;cur.shape=r.shape}(r.segs||[]).forEach((v,i)=>{if(ok(v)&&(!ok(cur.segs[i])||v<cur.segs[i]))cur.segs[i]=v})}
  if((Date.parse(r.created_at)||Date.now())>since)plays[r.track_id]=(plays[r.track_id]||0)+1}
function loadLocal(){
  try{const a=JSON.parse(store.get('hk-tracks')||'[]');Net.allLocal=(Array.isArray(a)?a:[]).map(d=>cleanTrack(d.id,d)).filter(Boolean)}catch(e){Net.allLocal=[]}
  try{Net.runs=JSON.parse(store.get(RUNS_KEY)||'{}')||{}}catch(e){Net.runs={}}
  localArea();
}
function localArea(){Net.tracks=(Net.allLocal||[]).filter(t=>t.world===W.seed)}
async function initNet(){
  if(!Backend.enabled){loadLocal();Net.loaded=true;netChanged();renderWorldPick();return}
  try{Net.me=await Backend.connect();Net.mode='shared';Net.isOwner=await Backend.isAdmin().catch(()=>false);
    const mine=await Backend.names([Net.me]).catch(()=>[]);if(mine[0])Net.names[Net.me]=mine[0].name||''}
  catch(e){Net.mode='local';Net.err='auth';loadLocal();Net.loaded=true;netChanged();return}
  await loadArea();
}
// Loads the tracks of the current world. A real place that has fewer than three tracks fitting
// inside it gets generated ones (short, medium, long) - shared, so they are made only once per area.
let areaLoading=null;
async function loadArea(){
  if(!W)return;
  if(Net.mode!=='shared'){localArea();netChanged();return}
  const key=(W.osm?'geo:':'')+W.seed;if(areaLoading&&Net.areaKey===key)return areaLoading;
  Net.areaKey=key;Net.loaded=false;netChanged();
  areaLoading=(async()=>{try{
    const box=worldBox();let rows=box?await Backend.tracksInBox(box):await Backend.tracksForWorld(W.seed);
    if(box&&rows.length<3&&W.genRouteFrom)rows=rows.concat(await autoTracks(3-rows.length,rows.length));
    if(Net.areaKey!==key)return;
    Net.tracks=rows.map(rowToTrack).filter(Boolean);
    const runs={},plays={},since=Date.now()-21*864e5;for(const r2 of await Backend.runsFor(Net.tracks.map(t=>t.id)))addRun(runs,plays,r2,since);
    Net.runs=runs;Net.plays=plays;
    const ids=[...new Set([...Net.tracks.map(t=>t.author),...Object.keys(runs)])].filter(id=>id&&!(id in Net.names));
    for(const p of await Backend.names(ids))Net.names[p.id]=p.name||'';
    Net.popular=await Backend.popular(21,10).catch(()=>[]);Net.err=null;
  }catch(e){Net.err=e&&e.message||'error'}
  Net.loaded=true;areaLoading=null;netChanged()})();
  return areaLoading;
}
async function autoTracks(n,have){
  const rr=rngFrom(hashStr(W.seed+':auto:'+have)),sizes=[['kort',5],['mellan',8],['lång',12]],out=[];
  for(let k=0;k<n;k++){const[label,legs]=sizes[(have+k)%3],g=W.genRouteFrom(rr,legs);if(!g||g.route.length<3)continue;
    const rings=g.route.map(p=>({x:+p.x.toFixed(2),z:+p.z.toFixed(2)})),splits=[];for(let i=2;i<rings.length-1;i+=3)splits.push(i);
    const tr={name:String(W.label||'Banan').slice(0,30)+', '+label,start:{x:g.start.x,z:g.start.z,h:null},rings,splits,segNames:[...splits,0].map((_,i)=>'Del '+(i+1)),len:routeLength(rings,g.start)};
    try{out.push(await Backend.insertTrack(trackToRow(tr,'auto')))}catch(e){}}
  return out;
}
const nameOf=uid=>uid===Net.me?'Du':(Net.names[uid]||'Någon');
function netChanged(){
  const n=Net.tracks.length;
  let note;
  if(Net.mode==='local')note=Net.err==='auth'?'Kunde inte ansluta, så banor och tider sparas bara på den här enheten.':'Banor och tider sparas bara på den här enheten.';
  else if(Net.err)note='Banorna kunde inte hämtas just nu.';
  else if(!Net.loaded)note='Hämtar banor…';
  else note=(n?n+(n===1?' bana här. ':' banor här. '):'Inga banor här än. ')+'Alla spelare ser samma banor och topplistor. Mest spelade senaste 21 dagarna står först.';
  $('netNote').textContent=note;
  if(!tracksUI.classList.contains('hidden'))renderTracks();
  if(!detailUI.classList.contains('hidden'))renderDetail();
}
function myEntry(tid,edge){const d=Net.runs[Net.me];const e=d&&d.t&&d.t[tid];return e&&e[edge]||null}
function lboard(tr,filter,seg){
  const rows=[];
  for(const[uid,doc]of Object.entries(Net.runs)){
    const e=doc&&doc.t&&doc.t[tr.id];if(!e||typeof e!=='object')continue;let best=null;
    for(const edge of Object.keys(EDGES)){
      if(filter!=='alla'&&filter!==edge)continue;const x=e[edge];if(!x)continue;
      const v=seg==null?x.total:(Array.isArray(x.segs)?x.segs[seg]:null);
      if(ok(v)&&(!best||v<best.t))best={t:v,edge};
    }
    if(best)rows.push({uid,t:best.t,edge:best.edge});
  }
  return rows.sort((a,b)=>a.t-b.t);
}
function saveRun(tid,edge,entry){
  const me=Net.runs.local||(Net.runs.local={t:{}});me.t=me.t||{};(me.t[tid]=me.t[tid]||{})[edge]=entry;store.set(RUNS_KEY,JSON.stringify(Net.runs));netChanged();
}
// shared mode: every finished run is stored (leaderboards and play counts come from these)
function recordRun(tid,edge,total,segs){
  const row={track_id:tid,edge,shape:cfg.shape,total:+total.toFixed(3),segs:segs.map(v=>ok(v)?+v.toFixed(3):null),start_id:raceStart};
  addRun(Net.runs,Net.plays,{...row,user_id:Net.me,created_at:new Date().toISOString()},Date.now()-21*864e5);netChanged();
  if(!raceStart){toast('Tiden sparades bara här: ingen kontakt med servern vid start',true);return}
  raceStart=null;Backend.insertRun(row).catch(()=>toast('Tiden kunde inte sparas',true));
}
async function saveTrack(tr){
  if(Net.mode==='local'){const data={name:tr.name,world:tr.world,worldLabel:tr.worldLabel,start:tr.start,rings:tr.rings,splits:tr.splits,segNames:tr.segNames,author:'local',created:Date.now(),len:Math.round(tr.len)};
    const t=cleanTrack(tr.id,data);(Net.allLocal=Net.allLocal||[]).push(t);store.set('hk-tracks',JSON.stringify(Net.allLocal));localArea();netChanged();return tr.id}
  try{const t=rowToTrack(await Backend.insertTrack(trackToRow(tr,'user')));Net.tracks.push(t);netChanged();return t.id}catch(e){return false}
}
async function deleteTrack(id){
  if(Net.mode==='local'){Net.allLocal=(Net.allLocal||[]).filter(t=>t.id!==id);store.set('hk-tracks',JSON.stringify(Net.allLocal));localArea();netChanged();return}
  try{await Backend.deleteTrack(id);Net.tracks=Net.tracks.filter(t=>t.id!==id);netChanged()}catch(e){toast('Banan kunde inte tas bort',true)}
}

function showOnly(el){for(const o of[menu,result,garage,tracksUI,detailUI,saveUI,$('importDlg')])o.classList.toggle('hidden',o!==el)}
function openImport(){showOnly($('importDlg'));$('iStatus').textContent='';$('iGo').disabled=false}
async function doImport(){
  const f=$('iFile').files&&$('iFile').files[0],name=($('iName').value||'').trim().slice(0,40);
  const st=$('iStatus');
  if(!f){st.textContent='Välj filen du exporterade från OpenStreetMap.';return}
  if(!name){st.textContent='Ge platsen ett namn.';return}
  if(f.size>40e6){st.textContent='Filen är för stor. Exportera ett mindre område.';return}
  $('iGo').disabled=true;st.textContent='Läser kartan…';await new Promise(r=>setTimeout(r,30));
  let d;
  try{const txt=await f.text();d=osmToWorld(parseOSM(txt),name)}catch(e){st.textContent='Filen gick inte att läsa. Använd filen map.osm från Exportera på openstreetmap.org.';$('iGo').disabled=false;return}
  const sts=worldStats(d);
  if(!sts.roads&&!sts.bld){st.textContent='Hittade inga vägar eller hus i filen. Zooma in och exportera igen.';$('iGo').disabled=false;return}
  await addTerrain(d,st);
  await saveImported(d,name,sts,st);
  $('iGo').disabled=false;$('iFile').value='';$('iName').value='';
}
// height data under the world; if that fails the ground is flat
async function addTerrain(d,st){
  st.textContent='Hämtar höjddata…';
  try{d.ter=await Places.fetchTerrain(d.lat0,d.lon0,d.b[0]-170,d.b[1]+170,d.b[2]-170,d.b[3]+170);d.v=2}
  catch(e){toast('Höjddata saknas, marken blir platt',true)}
}
async function saveImported(d,name,sts,st){
  const id='w'+Date.now().toString(36)+Math.random().toString(36).slice(2,6);worldCache.set(id,d);
  let shared=false;
  if(Net.mode==='shared'&&Net.assets&&Net.canWrite&&Net.me){
    try{st.textContent='Delar kartan…';const up=await Net.assets.upload(new Blob([JSON.stringify(d)],{type:'application/json'}),{filename:'world.json'});
      await Net.db.collection('worlds').doc(id).set({name,asset:up.id,lat0:d.lat0,lon0:d.lon0,stats:sts,author:Net.me,created:Date.now()});shared=true}
    catch(e){shared=false}
  }
  if(!shared){const list=localWorlds();list.push({id,name,stats:sts,created:Date.now()});store.set('hk-worlds',JSON.stringify(list));store.set('hk-wd:'+id,JSON.stringify(d))}
  selWorld='osm:'+id;store.set('hk-world',selWorld);
  st.textContent='Bygger världen…';await new Promise(r=>setTimeout(r,30));
  await prepareWorld(selWorld);
  showMenu();renderWorldPick();
  toast(name+': '+sts.bld+' hus, '+sts.roads+' vägar'+(shared?'':'. Bara på den här enheten'),true);
}
$('iGo').onclick=doImport;
// search for a place and fetch it straight from OpenStreetMap
async function findPlace(){
  const q=($('iSearch').value||'').trim(),st=$('iStatus'),box=$('iHits');if(!q)return;
  $('iFind').disabled=true;st.textContent='Söker…';box.textContent='';
  try{const hits=await Places.searchPlace(q);
    if(!hits.length)st.textContent='Hittade ingen plats med det namnet.';else st.textContent='Välj en plats:';
    for(const h of hits){const b=mkE('button','',null);const t=document.createElement('b');t.textContent=h.short;b.append(t,document.createTextNode(h.name));b.onclick=()=>fetchPlace(h);box.append(b)}}
  catch(e){st.textContent='Sökningen fungerade inte. Försök igen om en stund.'}
  $('iFind').disabled=false;
}
let fetching=false;
async function fetchPlace(h,halfSize){
  if(fetching)return;fetching=true;const st=$('iStatus'),box=$('iHits');
  for(const b of box.querySelectorAll('button'))b.disabled=true;
  try{
    const half=halfSize||+$('iSize').value||450,name=h.short.slice(0,40);
    const{txt,bounds}=await Places.fetchOSM(h.lat,h.lon,half,m=>st.textContent=m);
    st.textContent='Läser kartan…';await new Promise(r=>setTimeout(r,20));
    const osm=parseOSM(txt);osm.bounds=bounds;
    const d=osmToWorld(osm,name),sts=worldStats(d);
    if(!sts.roads&&!sts.bld){st.textContent='Hittade inga vägar eller hus där. Välj en annan plats.';return}
    await addTerrain(d,st);
    await saveImported(d,name,sts,st);
    box.textContent='';$('iSearch').value='';
  }catch(e){st.textContent='Kartan kunde inte hämtas: '+(e&&e.message||e)}
  finally{fetching=false;for(const b of box.querySelectorAll('button'))b.disabled=false}
}
$('iFind').onclick=findPlace;$('iSearch').addEventListener('keydown',e=>{if(e.key==='Enter')findPlace()});$('iCancel').onclick=()=>showMenu();
// opens the world a popular track belongs to, then its track list
async function travelTo(p){
  if(p.world_key){if(p.world_key==='lekplats')selWorld='lek';else{selWorld='gen';$('seed').value=p.world_key}store.set('hk-world',selWorld);renderWorldPick();await prepareWorld(currentKey(),true);openTracks();return}
  const lat=(p.min_lat+p.max_lat)/2,lon=(p.min_lon+p.max_lon)/2,span=Math.max((p.max_lat-p.min_lat)*110540,(p.max_lon-p.min_lon)*Math.cos(lat*Math.PI/180)*111320);
  openImport();await fetchPlace({lat,lon,short:p.place||p.name},clamp(span/2+150,300,620));openTracks();
}
function openTracks(){clearRec();state='menu';showOnly(tracksUI);hud.classList.add('hidden');status.classList.add('hidden');touchUI.classList.add('hidden');recBar.classList.add('hidden');
  $('recHint').textContent='Nya banor spelas in i ”'+worldName(currentKey())+'”. Byt värld i menyn.';renderTracks();netChanged()}
function renderTracks(){
  const list=$('trackList');list.innerHTML='';
  const ts=Net.tracks.slice().sort((a,b)=>(Net.plays[b.id]||0)-(Net.plays[a.id]||0)||b.created-a.created);
  for(const tr of ts){
    const b=mkE('button','titem');
    const l=mkE('div');l.appendChild(mkE('b',null,tr.name));
    const pl=Net.plays[tr.id]||0;l.appendChild(mkE('span',null,(tr.len/1000).toFixed(1).replace('.',',')+' km, '+(tr.splits.length+1)+' segment'+(pl?', '+pl+(pl===1?' åk':' åk')+' senaste 21 dagarna':'')+(tr.kind==='auto'?', föreslagen':'')));b.appendChild(l);
    const r=mkE('div','tr');const lead=lboard(tr,'alla')[0],mine=lboard(tr,'alla').find(x=>x.uid===Net.me);
    r.appendChild(mkE('b',null,lead?fmt(lead.t):'Ingen tid'));r.appendChild(mkE('span',null,lead?(lead.uid===Net.me?'Du leder':nameOf(lead.uid)+' leder'):'Bli först'));
    if(mine&&lead&&lead.uid!==Net.me)r.appendChild(mkE('span',null,'Du: '+fmt(mine.t)));
    b.appendChild(r);b.onclick=()=>openDetail(tr.id);list.appendChild(b);
  }
  if(!ts.length)list.appendChild(mkE('p','help','Spela in en bana genom att köra runt och sätta ut ringar, eller spara kvarterets föreslagna bana.'));
  $('bRec').disabled=$('bSuggest').disabled=$('bDraw').disabled=!Net.canWrite||(Net.mode==='shared'&&!Net.me);
  $('bGps').classList.toggle('hidden',!geoFrame());
  $('nameWrap').classList.toggle('hidden',Net.mode!=='shared');if(document.activeElement!==$('myName'))$('myName').value=Net.names[Net.me]||'';
  // the most played tracks everywhere: ride here, or travel to the place
  const pop=$('popList');pop.innerHTML='';$('popHead').classList.toggle('hidden',!(Net.mode==='shared'&&Net.popular.length));
  for(const p of Net.mode==='shared'?Net.popular:[]){
    const here=Net.tracks.find(t=>t.id===p.id),b=mkE('button','titem');const l=mkE('div');l.appendChild(mkE('b',null,p.name));
    l.appendChild(mkE('span',null,(p.place||'')+(p.place?', ':'')+(p.len_m/1000).toFixed(1).replace('.',',')+' km, '+p.plays+' åk'));b.appendChild(l);
    const rr=mkE('div','tr');rr.appendChild(mkE('b',null,here?'Här':'Åk dit'));b.appendChild(rr);
    b.onclick=()=>here?openDetail(p.id):travelTo(p);pop.appendChild(b);
  }
}
let detailId=null,dFilter='alla',delArm=false;
function openDetail(id){detailId=id;delArm=false;showOnly(detailUI);renderDetail()}
function renderDetail(){
  const tr=Net.tracks.find(t=>t.id===detailId);if(!tr){openTracks();return}
  $('dName').textContent=tr.name;
  $('dMeta').textContent='Kvarter: '+tr.worldLabel+'. '+(tr.len/1000).toFixed(1).replace('.',',')+' km, '+tr.rings.length+' ringar, '+(tr.splits.length+1)+' segment. Skapad av '+(Net.mode==='local'?'dig':nameOf(tr.author))+'.';
  const f=$('dFilter');f.innerHTML='';
  for(const[k,n]of[['alla','Alla kanter'],['rakblad','Rakblad'],['laser','Laser']]){const b=mkE('button','pill',n);b.setAttribute('aria-pressed',String(dFilter===k));b.onclick=()=>{dFilter=k;renderDetail()};f.appendChild(b)}
  const bl=$('dBoard');bl.innerHTML='';
  const rows=lboard(tr,dFilter);
  rows.slice(0,10).forEach((r,i)=>bl.appendChild(boardRow(i+1,r)));
  const mi=rows.findIndex(r=>r.uid===Net.me);if(mi>=10)bl.appendChild(boardRow(mi+1,rows[mi]));
  if(!rows.length)bl.appendChild(mkE('li','empty','Ingen har kört banan än.'));
  const sg=$('dSegs');sg.innerHTML='';
  tr.segNames.forEach((nm,si)=>{
    const srows=lboard(tr,dFilter,si),lead=srows[0],mine=srows.find(r=>r.uid===Net.me);
    const d=mkE('div','segrow');const l=mkE('div');l.appendChild(mkE('b',null,nm));
    l.appendChild(mkE('span',null,lead?('Rekord '+fmt(lead.t)+', '+nameOf(lead.uid)+' ('+EDGES[lead.edge].name.toLowerCase()+')'):'Inget rekord än'));d.appendChild(l);
    d.appendChild(mkE('b','mine',mine?fmt(mine.t):''));sg.appendChild(d);
  });
  const canDel=Net.mode==='local'||(tr.author&&tr.author===Net.me)||Net.isOwner;
  $('dDel').classList.toggle('hidden',!canDel);$('dDel').textContent=delArm?'Tryck igen för att ta bort':'Ta bort banan';
}
function boardRow(rank,r){
  const li=mkE('li',r.uid===Net.me?'me':null);li.appendChild(mkE('span','rk',String(rank)));li.appendChild(mkE('span','nm',nameOf(r.uid)));
  li.appendChild(mkE('span','eg',r.edge==='laser'?'Laser':'Rakblad'));li.appendChild(mkE('b',null,fmt(r.t)));return li;
}

// ---------- track editor: draw on the map, or walk the real place with GPS
function openTrackEditor(gps){
  const map=mapLayer(),g=geoFrame();
  if(!map){toast('Kartan är inte klar än');return}
  if(gps&&!g){toast('Gå och sätt ut fungerar på riktiga platser',true);return}
  clearRec();showOnly(null);
  openEditor({map,bounds:{minX:W.minX,maxX:W.maxX,minZ:W.minZ,maxZ:W.maxZ},mode:gps?'gps':'map',toXZ:g&&g.toXZ,toast:t=>toast(t,true),
    onCancel:()=>openTracks(),
    onDone:tr=>{rec={world:W.seed,worldLabel:String(W.label||'').slice(0,60),start:tr.start,rings:tr.rings,splits:tr.splits,meshes:[]};openSave(false)}});
}

// ---------- course recording
let rec=null;
function clearRec(){if(rec){for(const m of rec.meshes)world.remove(m)}rec=null;recBar.classList.add('hidden')}
async function startRecording(){
  clearRec();initAudio();if(!await prepareWorld(currentKey()))return;mode='free';curTrack=null;setRoute(W.genRoute,W.genStart);placePlayer();
  rec={world:W.seed,worldLabel:String(W.label||'').slice(0,60),start:{x:+P.x.toFixed(2),z:+P.z.toFixed(2),h:+P.h.toFixed(3)},rings:[],splits:[],meshes:[]};
  showOnly(null);hud.classList.remove('hidden');status.classList.remove('hidden');recBar.classList.remove('hidden');
  touchUI.classList.toggle('hidden',!isTouch());$('hTime').classList.add('hidden');$('hCp').classList.add('hidden');
  state='rec';refreshRings();updRec();toast('Kör banan och sätt ut ringar längs vägen',true);
}
function updRec(){if(rec)$('recInfo').textContent=rec.rings.length+(rec.rings.length===1?' ring, ':' ringar, ')+(rec.splits.length+1)+' segment'}
function ringMesh(p,prev,mat){const m=new THREE.Mesh(G.ring,mat);m.position.set(p.x,hAt(p.x,p.z)+3.2,p.z);m.rotation.y=Math.atan2(p.x-prev.x,p.z-prev.z);world.add(m);return m}
function recRing(){
  if(!rec||state!=='rec')return;if(rec.rings.length>=60){toast('Max 60 ringar');return}
  const p={x:+P.x.toFixed(2),z:+P.z.toFixed(2)},prev=rec.rings.length?rec.rings[rec.rings.length-1]:rec.start;
  if(Math.hypot(p.x-prev.x,p.z-prev.z)<10){toast('För nära förra ringen');return}
  rec.rings.push(p);rec.meshes.push(ringMesh(p,prev,ringMat.next));sfx('ring',0.7);updRec();
}
function recSplit(){
  if(!rec||state!=='rec')return;const i=rec.rings.length-1;if(i<0){toast('Sätt en ring först');return}
  const k=rec.splits.indexOf(i);
  if(k>=0){rec.splits.splice(k,1);rec.meshes[i].material=ringMat.next;toast('Segmentgränsen borttagen')}
  else{rec.splits.push(i);rec.meshes[i].material=ringMat.finish;toast('Nytt segment börjar efter den här ringen');sfx('ring_seg',0.7)}
  updRec();
}
function recUndo(){
  if(!rec||state!=='rec'||!rec.rings.length)return;const i=rec.rings.length-1;
  rec.rings.pop();world.remove(rec.meshes.pop());rec.splits=rec.splits.filter(s=>s!==i);updRec();
}
function recDone(){
  if(!rec)return;if(rec.rings.length<2){toast('Sätt minst två ringar');return}
  state='recpause';openSave(true);
}
async function suggestTrack(){
  clearRec();if(!await prepareWorld(currentKey()))return;setRoute(W.genRoute,W.genStart);
  const rs=W.genRoute.map(p=>({x:+p.x.toFixed(2),z:+p.z.toFixed(2)}));
  const splits=[];for(let i=2;i<rs.length-1;i+=3)splits.push(i);
  rec={world:W.seed,worldLabel:String(W.label||'').slice(0,60),start:{x:W.genStart.x,z:W.genStart.z,h:null},rings:rs,splits,meshes:[],suggested:true};
  openSave(false);
}
function openSave(canContinue){
  showOnly(saveUI);touchUI.classList.add('hidden');recBar.classList.add('hidden');
  rec.splits.sort((a,b)=>a-b);rec.splits=rec.splits.filter(s=>s<rec.rings.length-1);
  const len=routeLength(rec.rings,rec.start);
  $('sMeta').textContent=rec.worldLabel+', '+(len/1000).toFixed(2).replace('.',',')+' km, '+rec.rings.length+' ringar.';
  $('sName').value=rec.suggested?rec.worldLabel+' runt':'';
  const box=$('sSegs');box.innerHTML='';
  for(let i=0;i<=rec.splits.length;i++){const lb=mkE('label',null,'Segment '+(i+1));const inp=mkE('input');inp.maxLength=30;inp.placeholder='Segment '+(i+1);inp.className='segName';lb.appendChild(inp);box.appendChild(lb)}
  $('sErr').textContent='';$('sMore').classList.toggle('hidden',!canContinue);
}
async function doSave(){
  const name=$('sName').value.trim();if(!name){$('sErr').textContent='Ge banan ett namn.';return}
  const segNames=[...document.querySelectorAll('.segName')].map((e,i)=>e.value.trim()||('Segment '+(i+1)));
  const id='t'+Date.now().toString(36)+Math.random().toString(36).slice(2,7);
  $('sSave').disabled=true;$('sErr').textContent='Sparar…';
  const newId=await saveTrack({id,name:name.slice(0,40),world:rec.world,worldLabel:rec.worldLabel,start:rec.start,rings:rec.rings,splits:rec.splits,segNames,len:routeLength(rec.rings,rec.start)});
  $('sSave').disabled=false;
  if(!newId){$('sErr').textContent='Banan kunde inte sparas. Försök igen.';return}
  clearRec();
  openDetail(newId);
  toast('Banan är sparad');
}

// ---------- game flow
let raceWall0=0,raceStart=null;   // race clock (real time) and the database's start ticket
let state='menu',mode='race',raceT=0,cdT=0,cpIdx=0,orbit=0,gOrbit=0,curTrack=null,ringTimes=[],raceSegs=[],segBase=null;
function refreshRings(){
  const show=mode==='race'&&(state==='race'||state==='countdown'||state==='done');
  W.rings.forEach((m,i)=>{m.visible=show&&i>=cpIdx;m.material=i===cpIdx?(W.route[i].finish?ringMat.finish:ringMat.next):i===cpIdx+1?ringMat.after:ringMat.later});
  // a thin beam over the ring after the active one too
  const nn=W.route[cpIdx+1];beam2.visible=beam.visible&&!!nn;if(nn)beam2.position.set(nn.x,35,nn.z);
  const nx=W.route[cpIdx];beam.visible=mode==='race'&&!!nx&&(state==='race'||state==='countdown');
  if(nx)beam.position.set(nx.x,35,nx.z);
  let s='Ring <b>'+Math.min(cpIdx+1,W.route.length)+'/'+W.route.length+'</b>';
  if(curTrack){const ends=segEnds(curTrack);const si=Math.min(ends.findIndex(e=>e>=cpIdx),ends.length-1);s+=', segment <b>'+(si+1)+'/'+ends.length+'</b>'}
  setText($('hCp'),s);
}
let preparing=null;
async function prepareWorld(key,keep){
  if(W&&W.seed===key){if(W.eco)resetCounters();else if(!keep)resetWorld();showAttr();return true}
  if(key.startsWith('osm:')){
    if(preparing===key)return false;preparing=key;
    const known=worldCache.has(key.slice(4));if(!known)toast('Laddar kartan…');
    const d=await loadWorldData(key.slice(4));preparing=null;
    if(!d){toast('Kartan kunde inte laddas',true);return false}
    try{await whileBuilding(()=>buildWorldFromData(d,key))}catch(e){toast('Kartan kunde inte byggas',true);return false}
  }else await whileBuilding(()=>key==='falt'?buildMeadow():key==='lekplats'?buildPlayground():buildWorld(key));
  if(key==='falt'&&state==='menu')renderEcoInfo();
  placePlayer();showAttr();loadArea();return true;
}
function showAttr(){$('attr').classList.toggle('hidden',!(W&&W.osm))}
async function startGame(m,track){
  clearRec();initAudio();
  if(!track)store.set('hk-seed',$('seed').value);
  if(!await prepareWorld(track?track.world:currentKey()))return;
  mode=m;curTrack=track||null;
  if(track)setRoute(track.rings.map((p,i)=>({x:p.x,z:p.z,finish:i===track.rings.length-1})),track.start);
  else setRoute(W.genRoute,W.genStart);
  if(bail)endBail();
  placePlayer();cpIdx=0;raceT=0;ringTimes=[];raceSegs=[];
  segBase=track?myEntry(track.id,cfg.edge):null;
  showOnly(null);hud.classList.remove('hidden');status.classList.remove('hidden');
  touchUI.classList.toggle('hidden',!isTouch());
  $('hTime').classList.toggle('hidden',m!=='race');$('hCp').classList.toggle('hidden',m!=='race');
  if(m==='race'){state='countdown';cdT=3.0}else{state='free';toast(W.eco?(W.eco.all.length?'Välkommen tillbaka till fältet':isTouch()?'Tryck på Välj frö, så sår brädan där den klipper':'Ladda en frökapsel, så sår brädan där den klipper'):'Fri åkning. Klipp och fäll fritt!',!!W.eco)}
  refreshRings();
}
function showMenu(){
  if(swUpdate){swUpdate(true);return}   // a newer version is ready: switch now, between rides
  clearRec();state='menu';showOnly(menu);if(W&&W.eco){W.eco.save();ecoArm=false;renderEcoInfo()}
  hud.classList.add('hidden');status.classList.add('hidden');touchUI.classList.add('hidden');
  big.style.opacity=0;showBest();refreshRings();
}
function openGarage(){
  initAudio();placePlayer();P.boost=1;state='garage';gOrbit=P.h+2.3;
  showOnly(garage);refreshRings();renderGarage();
}
const OPTS=[
  {key:'shape',label:'Form',items:Object.entries(SHAPES).map(([v,s])=>[v,s.name])},
  {key:'deck',label:'Däck',color:true,items:DECKS},
  {key:'pattern',label:'Mönster',items:PATTERNS},
  {key:'blade',label:'Klingor och glöd',color:true,items:BLADES},
  {key:'suit',label:'Dräkt',color:true,items:SUITS},
];
function renderGarage(){
  const box=$('gOpts');box.innerHTML='';
  const ek=mkE('div','gopt');ek.appendChild(mkE('h3',null,'Kant'));const ep=mkE('div','edgePick');ek.appendChild(ep);box.appendChild(ek);renderEdgePick(ep);
  for(const o of OPTS){
    const sec=mkE('div','gopt');sec.appendChild(mkE('h3',null,o.label));
    const row=mkE('div','opts');
    for(const[v,name]of o.items){
      const b=mkE('button');b.setAttribute('aria-pressed',String(cfg[o.key]===v));
      if(o.color){b.className='sw';b.style.background=hex6(v);b.setAttribute('aria-label',name);b.title=name}else{b.className='pill';b.textContent=name}
      b.onclick=()=>{cfg[o.key]=v;store.set('hk-board',JSON.stringify(cfg));buildBoard();refreshTiers();renderGarage();sfx('ui',0.5)};
      row.appendChild(b);
    }
    sec.appendChild(row);
    if(o.key==='shape'){const p=mkE('p',null,SHAPES[cfg.shape].desc);p.id='gDesc';sec.appendChild(p)}
    box.appendChild(sec);
  }
}
function passRing(k){
  ringTimes[k]=raceT;addFlow(0.06);
  if(!curTrack)return;
  const ends=segEnds(curTrack),si=ends.indexOf(k);if(si<0)return;
  const t0=si===0?0:ringTimes[ends[si-1]],st=raceT-t0;raceSegs[si]=st;
  const pb=segBase&&Array.isArray(segBase.segs)?segBase.segs[si]:null;
  const recRow=lboard(curTrack,cfg.edge,si)[0];
  let msg=curTrack.segNames[si]+': '+fmt(st);
  if(recRow&&st<recRow.t)msg+=', nytt rekord!';else if(ok(pb))msg+=st<pb?', personbästa ('+fmtD(st-pb)+')':' ('+fmtD(st-pb)+')';else msg+=', första tiden';
  toast(msg,true);
}
function finish(){
  state='done';refreshRings();
  const t=raceT,mowed=Math.round(W.cutArea);
  sfx('finish',0.9);
  const rows=[];let title='I mål!';
  if(curTrack){
    const prev=segBase,edge=cfg.edge,before=lboard(curTrack,edge);
    const segs=curTrack.segNames.map((_,i)=>{const a=raceSegs[i],b=prev&&Array.isArray(prev.segs)?prev.segs[i]:null;return ok(b)&&(!ok(a)||b<=a)?b:(ok(a)?a:null)});
    const total=ok(prev&&prev.total)&&prev.total<=t?prev.total:t;
    const changed=!prev||total!==prev.total||segs.some((v,i)=>v!==(prev.segs||[])[i]);
    if(Net.mode==='shared')recordRun(curTrack.id,edge,t,curTrack.segNames.map((_,i)=>raceSegs[i]));
    else if(changed)saveRun(curTrack.id,edge,{total,shape:total===t?cfg.shape:(prev.shape||cfg.shape),at:Date.now(),segs});
    const others=before.filter(r=>r.uid!==Net.me),rank=others.filter(r=>r.t<total).length+1;
    const isRec=others.length?t<others[0].t:(!prev||!ok(prev.total)||t<prev.total);
    title=isRec?'Banrekord!':(prev&&ok(prev.total)&&t<prev.total?'Personbästa!':'I mål!');
    rows.push(['Tid',fmt(t)+(prev&&ok(prev.total)?' ('+fmtD(t-prev.total)+')':'')],['Plats ('+EDGES[edge].name.toLowerCase()+')',rank+' av '+(others.length+1)]);
    curTrack.segNames.forEach((nm,i)=>{const a=raceSegs[i],b=prev&&prev.segs?prev.segs[i]:null,r=lboard(curTrack,edge,i).filter(x=>x.uid!==Net.me)[0];
      rows.push([nm,fmt(a)+(r&&ok(a)&&a<r.t?', rekord':ok(b)&&ok(a)&&a<b?', personbästa':'')])});
  }else{
    const b=bestFor(W.seed),isBest=!b||t<b.time;if(isBest)store.set(BEST_KEY+W.seed,JSON.stringify({time:t,mowed}));
    title=isBest?'Nytt rekord!':'I mål!';rows.push(['Tid',fmt(t)],['Bästa snabbtävling här',fmt(isBest?t:b.time)]);
  }
  const c=W.cut;
  rows.push(['Klippt gräs',mowed+' m²'],['Buskar och häck',c.bush+' buskar, '+Math.round(W.hedgeM)+' m häck'],['Staket',c.fence+' delar'],['Träd fällda',c.small+' små, '+c.big+' stora'],['Rabatter du körde över',W.flowersCut+' blommor']);
  setTimeout(()=>{
    if(state!=='done')return;
    $('rTitle').textContent=title;const dl=$('rStats');dl.innerHTML='';
    for(const[k,v]of rows){dl.appendChild(mkE('dt',null,k));dl.appendChild(mkE('dd',null,v))}
    $('bBoard').classList.toggle('hidden',!curTrack);
    showOnly(result);touchUI.classList.add('hidden');
  },1100);
}
$('bRace').onclick=openTracks;$('bQuick').onclick=()=>startGame('race');
$('myName').addEventListener('change',()=>{const v=$('myName').value.trim().slice(0,24);if(Net.mode!=='shared'||!v)return;Net.names[Net.me]=v;Backend.setName(v).then(()=>toast('Namnet är sparat')).catch(()=>toast('Namnet kunde inte sparas',true))});$('bFree').onclick=()=>startGame('free');$('bGarage').onclick=openGarage;$('gDone').onclick=showMenu;
$('bAgain').onclick=()=>startGame(mode,curTrack);$('bMenu2').onclick=showMenu;$('bMenu').onclick=()=>{if(curTrack||state==='rec')openTracks();else showMenu()};
$('bBoard').onclick=()=>{if(curTrack)openDetail(curTrack.id)};
$('bTracks').onclick=openTracks;$('bDraw').onclick=()=>openTrackEditor(false);$('bGps').onclick=()=>openTrackEditor(true);$('tClose').onclick=showMenu;$('bRec').onclick=startRecording;$('bSuggest').onclick=suggestTrack;
$('dBack').onclick=openTracks;$('dRun').onclick=()=>{const tr=Net.tracks.find(t=>t.id===detailId);if(tr)startGame('race',tr)};
$('dDel').onclick=()=>{if(!delArm){delArm=true;renderDetail();return}const id=detailId;delArm=false;deleteTrack(id);openTracks()};
$('rRing').onclick=recRing;$('rSplit').onclick=recSplit;$('rUndo').onclick=recUndo;$('rDone').onclick=recDone;
$('sSave').onclick=doSave;$('sMore').onclick=()=>{showOnly(null);recBar.classList.remove('hidden');touchUI.classList.toggle('hidden',!isTouch());state='rec'};
$('sDrop').onclick=()=>{clearRec();openTracks()};
let view=store.get('hk-view')==='fp'?'fp':'tp';
function toggleView(){view=view==='fp'?'tp':'fp';store.set('hk-view',view);toast(view==='fp'?'Förstapersonsvy':'Tredjepersonsvy')}
$('bView').onclick=toggleView;
// the sound button steps through: sound and music, sound only, silent
const updMute=()=>{$('bMute').textContent=muted?'🔇':music?'🎵':'🔊';sfxMute(muted)};
$('bMute').onclick=()=>{if(muted){muted=false;music=true}else if(music)music=false;else muted=true;store.set('hk-muted',muted?'1':'0');store.set('hk-music',music?'1':'0');updMute();toast(muted?'Ljudet är av':music?'Ljud och musik':'Bara ljud')};updMute();
$('seed').value=store.get('hk-seed')||'Mitt kvarter';
$('seed').addEventListener('input',()=>{showBest()});$('seed').addEventListener('change',()=>{store.set('hk-seed',$('seed').value);if(selWorld==='gen'&&state==='menu')prepareWorld(currentKey(),true)});
$('seed').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();$('seed').blur();startGame('race')}});

// ---------- next ring marker
const _rm=new THREE.Vector3();
function updateRingMark(nx){
  const el=$('ringMark'),show=mode==='race'&&!!nx&&(state==='race'||state==='countdown');
  el.classList.toggle('hidden',!show);if(!show)return;
  _rm.set(nx.x,hAt(nx.x,nx.z)+3.2,nx.z).project(camera);
  const w=innerWidth,h=innerHeight,behind=_rm.z>1;let x=_rm.x,y=_rm.y;if(behind){x=-x;y=-y}
  const on=!behind&&Math.abs(x)<0.92&&Math.abs(y)<0.88,chev=el.firstChild;
  if(on){
    el.classList.remove('edge');el.style.transform='translate('+((x*0.5+0.5)*w-12).toFixed(1)+'px,'+((-y*0.5+0.5)*h-44).toFixed(1)+'px)';
    chev.style.transform='rotate(45deg)';
    $('ringDist').textContent=Math.round(Math.hypot(nx.x-P.x,nx.z-P.z))+' m';
  }else{
    // put it on an ellipse near the screen edge, pointing toward the ring
    const a=Math.atan2(y,x)||(-Math.PI/2),ex=Math.cos(a)*0.86,ey=Math.sin(a)*0.8;
    el.classList.add('edge');el.style.transform='translate('+((ex*0.5+0.5)*w-12).toFixed(1)+'px,'+((-ey*0.5+0.5)*h-12).toFixed(1)+'px)';
    chev.style.transform='rotate('+(-a*180/Math.PI-45).toFixed(1)+'deg)';
  }
}

// ---------- main loop
initMinimap(store);
let booted=false;whileBuilding(()=>selWorld==='falt'?buildMeadow():buildWorld($('seed').value)).then(()=>{placePlayer();renderWorldPick();showBest();refreshTiers();return initNet()}).then(()=>{renderWorldPick();showBest();if(currentKey()!==W.seed)return prepareWorld(currentKey(),true)}).finally(()=>{booted=true});
let benchLock=false,benchDrive=null;
const W_DEBUG={};if(import.meta.env.DEV)window.__hkDebug=W_DEBUG;
if(IS_PHONE)setLodRadius(60);   // phones: full detail and shadows only within 60 m
// game-side tuning values (see src/dev/tune.js): knock that throws you off (m/s), lowest board uprightness on landing
const GT={knock:11,landTilt:0.2,cutLoss:1};   // landTilt: board up-component below this at touchdown (about 78° off) throws you off
if(/[?&]tune=1/.test(location.search))import('./dev/tune.js').then(m=>m.openTuning(GT));
// level-of-detail centre: where the sun's shadow box is (around the player and a bit ahead), the map centre in the menu
function lodTick(force){if(!W||!W.lods)return;const menu=state==='menu';lodUpdate(W.lods,menu?0:P.x+Math.sin(P.h)*25,menu?0:P.z+Math.cos(P.h)*25,force)}
let last=performance.now(),fovNow=62,farOn=null;const motes=createMotes(IS_PHONE?150:600),_keep=new THREE.Vector3(),REDUCED=window.matchMedia('(prefers-reduced-motion: reduce)').matches;scene.add(motes.mesh);
const perf={acc:0,n:0,win:0,fps:60,good:0};let showFps=store.get('hk-fps')!=='0';
let edgeTold=false;
// The quality must not seesaw: if the frame rate falls soon after something was raised, that is what gets undone,
// and the next try waits three times as long (half-second windows: 4 s at first, at most about 3 minutes).
const raised={undo:null,t:0,wait:8};
function noteRaise(t,undo){raised.undo=undo;raised.t=t}
function undoRaise(t){const u=raised.undo;if(!u||t-raised.t>15000)return false;raised.undo=null;raised.wait=Math.min(360,raised.wait*3);u();return true}
function frame(t){
  if(building||!W){requestAnimationFrame(frame);last=t;return}
  Perf.frameStart(renderer);
  EDGE_U.uT.value=t/1000;EDGE_U.uP.value.set(P.x,0,P.z);
  requestAnimationFrame(frame);
  const rawDt=(t-last)/1000,dt=Math.min(0.033,rawDt);last=t;
  perf.acc+=rawDt;perf.n++;perf.win+=rawDt;
  if(perf.win>=0.5){const avg=perf.acc/perf.n;perf.fps=Math.round(1/avg);perf.acc=0;perf.n=0;perf.win=0;
    if(state==='menu'||benchLock){perf.good=0}
    else if(avg>1/52){perf.good=0;if(undoRaise(t)){}else if(POST.on&&t-postT>8000){POST.set(false);postT=t}else if(shadowLvl>1)setShadowLvl(shadowLvl-1);else if(grassQ>0)setGrassQ(grassQ-1);else if(prNow>PR_FLOOR){prNow=Math.max(PR_FLOOR,prNow-0.25);renderer.setPixelRatio(prNow);resize()}}
    else if(avg<1/57.5){perf.good++;if(perf.good>=raised.wait){perf.good=0;if(prNow<PR_CAP){const p0=prNow;prNow=Math.min(PR_CAP,prNow+0.25);renderer.setPixelRatio(prNow);resize();noteRaise(t,()=>{prNow=p0;renderer.setPixelRatio(p0);resize()})}else if(grassQ<GRASS_QMAX){const q0=grassQ;setGrassQ(q0+1);noteRaise(t,()=>setGrassQ(q0))}else if(shadowLvl<SHADOW_MAX){const s0=shadowLvl;setShadowLvl(s0+1);noteRaise(t,()=>setShadowLvl(s0))}else if(POST_OK&&!POST.on&&t-postT>8000){POST.set(true);postT=t}}}
    else perf.good=0;
    if(showFps)$('fps').textContent=perf.fps+' fps';}
  const playing=state==='race'||state==='free'||state==='rec';
  let active=false;
  if(state==='countdown'){
    const before=Math.ceil(cdT);cdT-=dt;const now=Math.ceil(cdT);
    if(now!==before&&now>0)sfx('tick',0.8);
    if(cdT<=0){state='race';raceT=0;raceWall0=performance.now();raceStart=null;
      if(Net.mode==='shared'&&curTrack&&curTrack.id){const tid=curTrack.id;Backend.startRun(tid).then(id=>{if(curTrack&&curTrack.id===tid)raceStart=id}).catch(()=>{raceStart=null})}
     big.textContent='KÖR!';big.style.opacity=1;sfx('go',0.9);setTimeout(()=>{if(big.textContent==='KÖR!')big.style.opacity=0},700)}
    else{big.textContent=String(now);big.style.opacity=1}
  }
  if(playing||state==='done'){
    {const endP=Perf.mark('physics');physics(dt,state==='done'||bail||capBusy()?NOINPUT:readInput());endP()}if(bail)updateBail(dt);P.simT=(P.simT||0)+dt;
    active=mow(dt);
    if(state==='race'){
      raceT=(performance.now()-raceWall0)/1000;const c=W.route[cpIdx];   // real time, so a slow frame rate gives no advantage
      if(c&&Math.hypot(P.x-c.x,P.z-c.z)<4.3){
        passRing(cpIdx);cpIdx++;
        if(cpIdx>=W.route.length)finish();
        else{sfx('ring',0.8);refreshRings()}
      }
    }
  }
  if(!(playing||state==='done'))Phys.stepIdle(dt);
  updateParticles(dt);updateFalls(dt);updateFlashes(dt);

  const sp=Math.hypot(P.vx,P.vz),fx=Math.sin(P.h),fz=Math.cos(P.h);
  board.position.set(P.x,P.y,P.z);
  // lateral acceleration across the board gives the lean (tan φ = a/g), like a snowboard in a carve
  // Lean comes from the carve itself: centripetal acceleration = speed x yaw rate (tan phi = a/g).
  // Bumps and slides do not tilt the board, so it stays level and precise when going straight.
  {let dh=P.h-lastV.h;dh=Math.atan2(Math.sin(dh),Math.cos(dh));const over=P.q.x*P.q.x+P.q.z*P.q.z>0.25;   // upside down in a flip the nose points back: that is no turn
    const yaw=(playing||state==='done')&&dt>0&&!over?dh/dt:0;lastV.h=P.h;
    latA+=(clamp(yaw,-4,4)-latA)*Math.min(1,6*dt);}
  const fwdSp=P.vx*fx+P.vz*fz,leanT=P.grounded&&sp>3?clamp(Math.atan(-fwdSp*latA/9.81),-0.95,0.95):0;leanS+=(leanT-leanS)*Math.min(1,7*dt);
  // the board follows the rider's weight: nose dips a little on throttle, rises when braking
  board.quaternion.copy(P.q);board.rotateZ(leanS);board.rotateX(clamp(RIDER.shift,-1,1)*(RIDER.shift>0?0.035:0.07));
  // Balance: the feet push on the rider with m(a - g), so the centre of mass must sit on that line.
  // Take the board's real acceleration, add gravity, and turn it into the board's frame:
  // pitch > 0 means lean toward the nose (speeding up), < 0 toward the tail (braking, or riding uphill).
  if(dt>0){const k=Math.min(1,10*dt);accW.x+=((P.vx-lastV.vx)/dt-accW.x)*k;accW.y+=((P.vy-lastV.vy)/dt-accW.y)*k;accW.z+=((P.vz-lastV.vz)/dt-accW.z)*k;lastV.vx=P.vx;lastV.vy=P.vy;lastV.vz=P.vz}
  _ua.set(clamp(accW.x,-25,25),clamp(accW.y,-25,25)+9.81,clamp(accW.z,-25,25)).applyQuaternion(_balQ.copy(P.q).invert());
  const balPitch=P.grounded?clamp(_ua.z/Math.max(2,_ua.y),-0.8,0.8):0;
  const runPose=poseMount();
  const rs=bail?{hand:board.position,reach:0}:RIDER.update({pitch:balPitch*mount.R,sp,thr:P.thr||0,brake:!!P.brake,press:!!P.press&&mount.R===1,lean:leanS,yaw:latA,vy:P.vy||0,air:!P.grounded,landed:Math.max(P.landed||0,mountLand),run:runPose,dt});mountLand=0;
  // deep turn at speed: the inner hand brushes through tall grass
  if(playing&&rs.reach>0.5&&sp>7&&P.grounded&&W.n)handBrush(rs.hand,dt);
  cutFlash*=Math.exp(-5*dt);
  edgeMat.emissiveIntensity=(cfg.edge==='laser'?1:0.3)+(active?0.5:0)+cutFlash*0.9;
  glowMat.opacity=(0.45+0.35*Math.min(1,sp/20)+0.1*Math.sin(t*0.012))*0.5;
  glow2Mat.opacity=(0.12+0.15*Math.min(1,sp/25)+cutFlash*0.1)*0.4*(parts.scale.x>0.99?1:0);
  if(laserFX){laserFX.fan1.visible=laserFX.fan2.visible=laserFX.sheet.visible=laserFX.beamL.visible=parts.scale.x>0.99;   // the beams light up when the board is down
    const pu=0.5+0.5*Math.sin(t*0.025),hot=active?1:0;
    laserFX.fan1.material.opacity=0.35+0.3*pu+0.3*hot+cutFlash*0.3;laserFX.fan2.material.opacity=0.1+0.12*pu+0.15*hot;
    laserFX.sheet.material.opacity=0.18+0.5*Math.min(1,sp/20)+0.3*hot;
    const scan=(t*0.004)%1;laserFX.beamL.position.z=curShape.hl+0.1+scan*(laserFX.sl-0.3);laserFX.beamL.material.opacity=1;}
  updateTrails(sp);
  shadow.position.set(P.x,P.gy+0.045,P.z);const hs=1/(1+Math.max(0,P.y-P.gy-HOVER)*0.5);shadow.scale.set(hs,1,hs);shadow.visible=!sun.castShadow;shadow.material.opacity=0.16*hs*clamp((parts.scale.x-0.84)/0.16,0,1);
  const nx=W.route[cpIdx];
  updateRingMark(nx);
  // rings always face the player (turn around the vertical), so you can fly through them from any direction
  {const face=m=>{if(!m.visible)return;const dx=m.position.x-P.x,dz=m.position.z-P.z;if(dx*dx+dz*dz<1)return;let e=Math.atan2(dx,dz)-m.rotation.y;e=Math.atan2(Math.sin(e),Math.cos(e));m.rotation.y+=e*Math.min(1,6*dt)};
    W.rings.forEach(face);if(rec&&rec.meshes)rec.meshes.forEach(face)}
  W.rings.forEach((m,i)=>{if(i===cpIdx)m.rotation.z+=dt*1.2});

  const wantFar=state==='menu';if(wantFar!==farOn){farOn=wantFar;setRange(farOn)}
  rider.visible=!(view==='fp'&&!capBusy()&&state!=='menu'&&state!=='garage');
  if(bail){
    const k=1-Math.exp(-4*dt),bp=bail.pos;camera.position.x+=(bp.x-Math.sin(camH)*6-camera.position.x)*k;camera.position.y+=(bp.y+3-camera.position.y)*k;camera.position.z+=(bp.z-Math.cos(camH)*6-camera.position.z)*k;camera.lookAt(bp.x,bp.y+0.3,bp.z);
  }else if(state==='menu'){
    orbit+=dt*0.05;const rad=Math.max(W.maxX-W.minX,W.maxZ-W.minZ)*0.5;
    camera.position.set(Math.cos(orbit)*rad,rad*0.55,Math.sin(orbit)*rad);camera.lookAt(0,0,0);
    if(fovNow!==55){fovNow=55;camera.fov=55;camera.updateProjectionMatrix()}
  }else if(state==='free'&&capBusy()){
    // loading a capsule: a close look at the board in the hand
    const k=1-Math.exp(-6*dt),rx=fz,rz=-fx,s=CAPCAM;camera.position.x+=(P.x+rx*s[0]+fx*s[2]-camera.position.x)*k;camera.position.y+=(P.gy+s[1]-camera.position.y)*k;camera.position.z+=(P.z+rz*s[0]+fz*s[2]-camera.position.z)*k;
    camera.lookAt(P.x-fx*0.6,P.gy+0.3,P.z-fz*0.6);camOff=camera.position.y-camY;glideFov(50,dt);
  }else if(state!=='garage'&&view==='fp'){
    camH=P.h;
    const crouchY=-0.12*Math.min(1,sp/30);
    camera.position.set(P.x-fx*1.15+(Math.random()-0.5)*shake*0.6,P.y+1.38+crouchY+(Math.random()-0.5)*shake*0.6,P.z-fz*1.15);
    shake*=Math.exp(-6*dt);
    {const hT=!P.grounded&&sp>3?Math.atan2(P.vx,P.vz):P.h;camera.lookAt(P.x+Math.sin(hT)*16,P.y+0.25,P.z+Math.cos(hT)*16)}
    camera.rotateZ(leanS*0.45);
    camSp+=(sp-camSp)*(1-Math.exp(-1.5*dt));camY=P.y;camVY=0;glideFov(Math.min(98,72+camSp*0.65+(P.bst||0)*4),dt);
  }else if(state==='garage'){
    gOrbit+=dt*0.35;
    camera.position.set(P.x+Math.sin(gOrbit)*4.2,P.y+1.7,P.z+Math.cos(gOrbit)*4.2);camera.lookAt(P.x,P.y-0.55,P.z);
    if(fovNow!==50){fovNow=50;camera.fov=50;camera.updateProjectionMatrix()}
  }else{
    const hT=!P.grounded&&sp>3?Math.atan2(P.vx,P.vz):P.h;let dh=hT-camH;dh=Math.atan2(Math.sin(dh),Math.cos(dh));camH+=dh*Math.min(1,4*dt);
    const cx=Math.sin(camH),cz=Math.cos(camH),e=v=>1-Math.exp(-v*dt);
    // the camera follows the ride: further out with speed and in the air, up over a downhill and low on a climb,
    // sinking when you press down, always eased so nothing jerks
    camSp+=(sp-camSp)*e(1.5);camAir+=((P.trickAir&&P.y-P.gy>1.6?1:0)-camAir)*e(1.3);   // only real jumps move it out, not hops
    // height: follow the general rise and fall of the ride (its smoothed vertical speed), and let bumps move the
    // board in the picture instead of the picture itself
    camVY+=(clamp(P.vy||0,-30,30)-camVY)*e(2.2);camY+=camVY*dt;camY+=(P.y-camY)*e(2.6);
    camY=clamp(camY,P.y-1.6,P.y+1.6);camPress+=((P.press?1:0)-camPress)*e(5);
    camSlope+=(clamp((P.vy||0)/Math.max(4,sp),-0.6,0.6)-camSlope)*e(0.9);
    const dist=5.1+camSp*0.055+camAir*1.5,hgt=2.2+camSp*0.012+camAir*0.7-camPress*0.3-camSlope*1.5;
    let tx=P.x-cx*dist,ty=camY+hgt,tz=P.z-cz*dist,k=1-Math.exp(-7*dt);
    // a house between the rider and the camera: move the camera in front of it (fast, so it never shows the inside)
    if(W.houseMesh){camRay.ray.origin.set(P.x,P.y+1.3,P.z);camRay.ray.direction.set(tx-P.x,ty-P.y-1.3,tz-P.z);const L=camRay.ray.direction.length();camRay.ray.direction.multiplyScalar(1/L);camRay.far=L+0.4;
      const hit=camRay.intersectObject(W.houseMesh,false)[0];if(hit){const d=Math.max(0.6,hit.distance-0.4);tx=P.x+camRay.ray.direction.x*d;ty=P.y+1.3+camRay.ray.direction.y*d;tz=P.z+camRay.ray.direction.z*d;k=1-Math.exp(-25*dt)}}
    if(W.heightAt)ty=Math.max(ty,W.heightAt(tx,tz)+0.6);
    camera.position.x+=(tx-camera.position.x)*k;camera.position.z+=(tz-camera.position.z)*k;
    camOff+=(clamp(ty-camY,-8,12)-camOff)*k;camera.position.y=camY+camOff;   // height rides on camY, like the look target, so climbs and drops do not tip the view
    shake*=Math.exp(-6*dt);
    camera.position.x+=(Math.random()-0.5)*shake;camera.position.y+=(Math.random()-0.5)*shake;
    {const ax=!P.grounded&&sp>3?P.vx/sp:fx,az=!P.grounded&&sp>3?P.vz/sp:fz;camLX+=(ax-camLX)*e(9);camLZ+=(az-camLZ)*e(9)}   // in the air look along the flight, not along the spinning board
    camera.lookAt(P.x+camLX*4,camY+0.9+camSlope*2.5-camAir*0.3,P.z+camLZ*4);if(!calmMotion.matches)camera.rotateZ(leanS*0.1);
    glideFov(Math.min(92,59+camSp*0.8+(P.bst||0)*4),dt);
  }

  if(state!=='menu'&&state!=='garage'){
    setText($('speed'),'<b>'+Math.round(sp*3.6)+'</b> km/h');
    setText($('hTime'),'<b>'+fmt(state==='countdown'?0:raceT)+'</b>');
    const m=Math.round(W.cutArea);
    if(W.eco){const e=W.eco,nx=PLANTS[e.open];setText($('hMow'),'Mångfald <b>'+e.points+'</b>'+(nx?' / '+nx.need:''));const bal=e.balance();setText($('hFell'),'Balans <b>'+(bal<10?bal.toFixed(1).replace('.',','):Math.round(bal))+' %</b>')}
    else setText($('hMow'),mode==='free'?('Klippt <b>'+m+' m²</b> ('+Math.floor(100*W.cutArea/Math.max(1,W.totalArea))+' %)'):('Klippt <b>'+m+' m²</b>'));
    if(!W.eco)setText($('hFell'),'Träd <b>'+(W.cut.small+W.cut.big)+'</b>');
    let tier=null;for(const[k,v]of TIERLIST){if(sp>=v){tier=[k,TIERDO[k]];break}}
    if(tier&&tier[0]==='grass'&&!P.grounded)tier=null;
    const cls=tier?(tier[0]==='big'?'chip hot':'chip on'):(touchedGrass&&playing?'chip slow':'chip');
    if(status.className!==cls)status.className=cls;
    setText(stText,canLoad()?(capBusy()?'Frökapsel':isTouch()?'Tryck på Välj frö':'E: ladda en frökapsel'):W.eco&&W.eco.sow&&sowOk>0?(tier?'Klipper, sår ':'Sår ')+PLANTS[W.eco.sel].name.toLowerCase():tier?tier[1]:(touchedGrass&&playing?'För sakta, gräset bromsar':(!P.grounded?'I luften':'Klipper från '+Math.round(TIER.grass*3.6)+' km/h')));
    drawMinimap(P,W.eco?null:W.route,state==='race'||state==='countdown'?cpIdx:-1);
    $('boostBar').style.transform='scaleX('+P.boost.toFixed(3)+')';$('boostBar').style.opacity=boostEmpty?0.35:1;   // dim: empty, filling up
    const fill=$('spdFill');fill.style.transform='scaleX('+Math.min(1,sp/SPD_MAX).toFixed(3)+')';fill.style.background=tier?TIERCOL[tier[0]]:'var(--muted)';
  }
  {const fx2=$('speedfx'),play2=state==='race'||state==='free'||state==='rec'||state==='done';const o=play2?clamp((sp-22)/14,0,0.28)+(P.bst||0)*0.08*clamp((sp-18)/4,0,1):0;
    fx2.style.opacity=o.toFixed(2);if(o>0)fx2.style.transform='rotate('+((Math.random()-0.5)*1.2).toFixed(2)+'deg) scale('+(1+Math.random()*0.03).toFixed(3)+')';
    $('fps').classList.toggle('hidden',!(showFps&&state!=='menu'))}
  showMinimap(state!=='menu'&&state!=='garage'&&!hud.classList.contains('hidden'));
  if(toastT>0){toastT-=dt;if(toastT<=0)$('toast').style.opacity=0}
  mowLevel*=Math.exp(-4*dt);
  audioFrame((playing||state==='done'||state==='garage')&&!muted&&(state==='garage'||mount.D>0.5),state==='garage'?0:sp,P.bst||0,!!P.grounded,mowLevel,cfg.edge==='laser'&&(playing||state==='garage')&&!muted,!!active&&!muted,dt);

  musicFrame((playing||state==='done')&&!muted&&music,sp,flow,!!P.grounded);
  {const s=Math.max(sp,0.1);if(sp>1)W.grass.wake(P.x,P.z,P.vx/s,P.vz/s,(playing||state==='done')&&P.y-P.gy<1.5?clamp((sp-3)/18,0,1)*0.9:0);else W.grass.wake(P.x,P.z,fx,fz,0)}
  if(W.eco){const e=W.eco;e.update(dt,P,state==='free'&&P.y-P.gy<1.3?Math.min(1,sp/8):0);if(playing){flyT-=dt;const pl=e.plotAt(P.x,P.z);if(flyT<=0&&pl>=0&&e.kinds[pl]>2){flyT=2.5/e.kinds[pl]+Math.random();const a=P.h+(Math.random()-0.5)*2,d=6+Math.random()*12,x=P.x+Math.sin(a)*d,z=P.z+Math.cos(a)*d;life.butterfly(x,hAt(x,z)+0.6,z,(Math.random()-0.5)*3,(Math.random()-0.5)*3)}}}
  capFrame(dt);
  life.update(t/1000,renderer.domElement.height);
  {const c=mount.D>0.6&&!bail?Math.max(0.03,P.y-P.gy-0.12):9;W.grass.under(P.x,P.z,fx,fz,curShape.hw+0.12,curShape.hl+0.12,c);if(W.eco)W.eco.u.uB.value.w=c}
  if(import.meta.env.DEV&&window.__hkCam)window.__hkCam(camera,board);
  if(W.grass)W.grass.update(camera,t/1000,SUN_DIR);
  sky.position.copy(camera.position);SKY_U.uSkyT.value=t/1000;motes.update(t/1000,renderer.domElement.height,hAt(camera.position.x,camera.position.z),snowy_);motes.mesh.visible=state!=='menu';
  if(state==='menu'||state==='garage')placeSun(state==='garage'?P.x:0,0,state==='garage'?P.z:0);else placeSun(P.x+Math.sin(P.h)*22,P.gy,P.z+Math.cos(P.h)*22);
  if(riderModel){riderModel.update(runPose);gripBoard()}
  lodTick();
  {const endR=Perf.mark('render');if(W.water)W.water.update(renderer,scene,camera,t/1000,[...W.grass.meshes,motes.mesh],sky);
    if(POST.on&&!benchLock){POST.aim(rawDt,playing&&!REDUCED?clamp((sp-8)/14,0,1):0,_keep.set(P.x,P.y+0.8,P.z));POST.render(dt)}else renderer.render(scene,camera);endR()}
  Perf.frameEnd(renderer,rawDt);
}
requestAnimationFrame(frame);
// ?perf=1 shows the measurement overlay (works in the published game too, e.g. on a phone)
if(/[?&]perf=1/.test(location.search)){Perf.enableGpu(renderer);Perf.showOverlay(()=>({träd:W&&W.trees?W.trees.length:0,kroppar:Phys.colliderCount(),skugga:shadowLvl,gräs:grassQ,pr:prNow}))}
document.addEventListener('visibilitychange',()=>{sfxPause(document.hidden);if(document.hidden&&W&&W.eco)W.eco.save()});
window.addEventListener('pagehide',()=>{if(W&&W.eco)W.eco.save()});
// debugging in development mode
if(import.meta.env.DEV)window.__hk={P,mount,get parts(){return parts},get W(){return W},get state(){return state},keys,Phys,get shape(){return curShape},cfg,renderer,sun,scene,camera,RIDER,Backend,sfxState,get Net(){return Net},get riderModel(){return riderModel},CAPCAM,get flow(){return flow},set flow(v){flow=v},life,musicState,board,startBail,get bail(){return bail},get POST(){return POST},unlockBench(){benchLock=false}};
// dev only: benchmark. Builds a saved place from tests/fixtures/<name>.json with fixed settings, renders
// two fixed views for exact counts, then rides on autopilot along the generated route and records every frame.
if(import.meta.env.DEV)window.__hkBench=async(name,rideSec=8,steps=480)=>{
  for(let i=0;i<300&&!booted;i++)await new Promise(r=>setTimeout(r,100));   // let the start-up world finish first
  season='summer';benchLock=true;setShadowLvl(2);prNow=1;renderer.setPixelRatio(1);resize();
  const d=await (await fetch('/tests/fixtures/'+name+'.json')).json();
  const lt=[];let po=null;try{po=new PerformanceObserver(l=>{for(const e of l.getEntries())lt.push(e.duration)});po.observe({type:'longtask'})}catch(e){}
  const t0=performance.now();await whileBuilding(()=>buildWorldFromData(d,'bench:'+name));await new Promise(r=>setTimeout(r,50));if(po)po.disconnect();const buildBlockMs=Math.round(Math.max(0,...lt));if(grassQ!==2)setGrassQ(2);placePlayer();const buildMs=performance.now()-t0;
  setRoute(W.genRoute,W.genStart);placePlayer();mode='free';state='free';showOnly(null);hud.classList.remove('hidden');
  const views={};
  const shot=(nm,set)=>{set(camera);W.grass&&W.grass.update(camera,1,SUN_DIR);sky.position.copy(camera.position);renderer.info.autoReset=false;renderer.info.reset();
    const t1=performance.now();renderer.render(scene,camera);const ms=performance.now()-t1;views[nm]={calls:renderer.info.render.calls,tris:renderer.info.render.triangles,ms:Math.round(ms*10)/10}};
  lodTick(true);board.position.set(P.x,P.y,P.z);board.quaternion.copy(P.q);rider.visible=true;board.visible=true;   // the player is in view, as when riding
  const s0=W.genStart,n0=W.route[0]||{x:s0.x+1,z:s0.z},a0=Math.atan2(n0.x-s0.x,n0.z-s0.z),y0=hAt(s0.x,s0.z);
  camera.fov=62;camera.near=0.08;camera.far=400;camera.updateProjectionMatrix();
  shot('ground',c=>{c.position.set(s0.x-Math.sin(a0)*6,y0+2.4,s0.z-Math.cos(a0)*6);c.lookAt(s0.x+Math.sin(a0)*20,y0+1,s0.z+Math.cos(a0)*20);placeSun(s0.x,y0,s0.z)});
  shot('over',c=>{const R=Math.max(W.maxX-W.minX,W.maxZ-W.minZ);c.position.set(-R*0.3,hAt(0,0)+R*0.22,R*0.3);c.lookAt(0,hAt(0,0),0);placeSun(0,hAt(0,0),0)});
  // autopilot: full throttle and boost, steer toward the next route point
  let wp=0,dist=0,px=P.x,pz=P.z;benchDrive=()=>{dist+=Math.hypot(P.x-px,P.z-pz);px=P.x;pz=P.z;const pts=W.route;if(!pts.length)return{thr:1,steer:0,boost:true,jump:false};let c=pts[wp%pts.length];if(Math.hypot(c.x-P.x,c.z-P.z)<8){wp++;c=pts[wp%pts.length]}
    let e=Math.atan2(c.x-P.x,c.z-P.z)-P.h;e=Math.atan2(Math.sin(e),Math.cos(e));return{thr:1,steer:clamp(-e*2,-1,1),boost:true,jump:false}};
  // physics: fixed 1/60 s steps on autopilot without rendering, the same on every machine
  const ph=[];state='bench';for(let i=0;i<steps;i++){const t1=performance.now();physics(1/60,benchDrive());if(bail)updateBail(1/60);mow(1/60);ph.push(performance.now()-t1)}
  ph.sort((a,b)=>a-b);const physicsSim={steps,msAvg:Math.round(ph.reduce((a,b)=>a+b,0)/steps*100)/100,msP95:Math.round(ph[Math.floor(steps*0.95)]*100)/100,meters:Math.round(dist)};
  if(bail)endBail();placePlayer();state='free';
  let ride=null;if(rideSec>0){await Perf.enableGpu(renderer);await new Promise(r=>setTimeout(r,800));Perf.startRecording();await new Promise(r=>setTimeout(r,rideSec*1000));ride=Perf.summarize(Perf.stopRecording())}
  benchDrive=null;const tR=performance.now();
  let casters=0;world.traverse(o=>{if(o.castShadow&&o.visible)casters+=o.isInstancedMesh?o.count:1});
  void tR;return{name,buildMs:Math.round(buildMs),buildBlockMs,trees:W.trees.length,obstacles:W.obs.length,colliders:Phys.colliderCount(),shadowCasters:casters,views,physicsSim,ride};
};
// dev only: fetch a real place by name and frame it for inspection, without saving or sharing anything
if(import.meta.env.DEV)window.__hkTour=async(q,half=450)=>{
  const hits=await Places.searchPlace(q);if(!hits.length)return{q,error:'not found'};const h=hits[0];
  const{txt,bounds}=await Places.fetchOSM(h.lat,h.lon,half,()=>{});const tm={};let t0=performance.now();const osm=parseOSM(txt);osm.bounds=bounds;tm.parse=performance.now()-t0;t0=performance.now();
  const d=osmToWorld(osm,h.short.slice(0,40));tm.toWorld=performance.now()-t0;t0=performance.now();if(import.meta.env.DEV){window.__lastOsm=osm;window.__lastD=d}try{d.ter=await Places.fetchTerrain(d.lat0,d.lon0,d.b[0]-170,d.b[1]+170,d.b[2]-170,d.b[3]+170);d.v=2}catch(e){}
  tm.terrain=performance.now()-t0;t0=performance.now();await whileBuilding(()=>buildWorldFromData(d,'tour:'+q));placePlayer();tm.build=performance.now()-t0;for(const k in tm)tm[k]=Math.round(tm[k]);window.__tourTimes=tm;
  const sp={};for(const t of W.trees)sp[SPECIES[t.sp].name]=(sp[SPECIES[t.sp].name]||0)+1;
  let lo=1e9,hi=-1e9;if(TER)for(const v of TER.heights){lo=Math.min(lo,v);hi=Math.max(hi,v)}
  const views={
    over:cam=>{const cx=(W.minX+W.maxX)/2,cz=(W.minZ+W.maxZ)/2,R=Math.max(W.maxX-W.minX,W.maxZ-W.minZ);cam.position.set(cx-R*0.45,hAt(cx,cz)+R*0.32,cz+R*0.45);cam.lookAt(cx,hAt(cx,cz),cz);placeSun(cx,hAt(cx,cz),cz)},
    ground:cam=>{const s=W.genStart,n=W.route[0]||{x:s.x+1,z:s.z},a=Math.atan2(n.x-s.x,n.z-s.z),y=hAt(s.x,s.z);cam.position.set(s.x-Math.sin(a)*6,y+2.4,s.z-Math.cos(a)*6);cam.lookAt(s.x+Math.sin(a)*20,y+1,s.z+Math.cos(a)*20);placeSun(s.x,y,s.z)},
    trees:cam=>{const t=W.trees[Math.floor(W.trees.length/2)]||{x:0,z:0},y=hAt(t.x,t.z);cam.position.set(t.x+24,y+5,t.z+24);cam.lookAt(t.x,y+3,t.z);placeSun(t.x,y,t.z)},
  };
  window.__hkView=name=>{camera.fov=60;camera.near=0.5;camera.far=1600;scene.fog.near=600;scene.fog.far=1500;camera.updateProjectionMatrix();views[name](camera);
    W.grass&&W.grass.update(camera,1,SUN_DIR);sky.position.copy(camera.position);renderer.render(scene,camera);window.__hkCam=c=>{views[name](c);W.grass&&W.grass.update(c,1,SUN_DIR)}};
  return{q,place:h.name.slice(0,80),lat:+h.lat.toFixed(3),zone:W.terrain?.zone??TER?.zone,treeline:Math.round(TER?.treeline??0),base:Math.round(TER?.base??0),relief:Math.round(hi-lo),
    trees:W.trees.length,species:sp,houses:W.obs.filter(o=>o.t==='p').length,streets:(W.mapStreets||[]).length,grassM2:Math.round(W.totalArea)};
};
// dev: run n physics steps at once with input from fn (headless tests render far slower than real time)
if(import.meta.env.DEV)window.__hkStep=(n,fn)=>{let bails=0,soft=0,air=0,sum=0,top=0;for(let i=0;i<n;i++){const f0=flow,b0=!!bail;physics(1/60,bail?NOINPUT:fn(P,i));if(bail)updateBail(1/60);mow(1/60);if(bail&&!b0)bails++;if(P.landed>2.5&&flow>f0+0.1)soft++;if(!P.grounded)air++;const s=Math.hypot(P.vx,P.vz);sum+=s;top=Math.max(top,s)}return{bails,soft,air:Math.round(100*air/n),avg:+(sum/n*3.6).toFixed(1),top:+(top*3.6).toFixed(1),flow:+flow.toFixed(2),why:window.__lastBail}};
