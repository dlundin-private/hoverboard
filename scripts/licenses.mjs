// Collects the license texts of the bundled third-party libraries into
// public/licenses.txt, which ships with the build (Apache-2.0 and MIT require it).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const libs = [
  { name: 'three.js', pkg: 'three', url: 'https://threejs.org' },
  { name: 'Rapier (rapier3d-compat)', pkg: '@dimforge/rapier3d-compat', url: 'https://rapier.rs' },
  { name: 'supabase-js', pkg: '@supabase/supabase-js', url: 'https://supabase.com' },
  { name: 'postprocessing (pmndrs)', pkg: 'postprocessing', url: 'https://github.com/pmndrs/postprocessing', file: 'LICENSE.md' },
  { name: 'N8AO', pkg: 'n8ao', url: 'https://github.com/N8python/n8ao' },
  { name: 'three-mesh-bvh', pkg: 'three-mesh-bvh', url: 'https://github.com/gkjohnson/three-mesh-bvh' },
  { name: 'howler.js', pkg: 'howler', url: 'https://howlerjs.com', file: 'LICENSE.md' },
  { name: 'stats-gl', pkg: 'stats-gl', url: 'https://github.com/RenaudRohlinger/stats-gl', mit: 'Renaud Rohlinger' },
  { name: 'Workbox (service worker, via vite-plugin-pwa)', pkg: 'workbox-window', url: 'https://developer.chrome.com/docs/workbox' },
  { name: 'vite-plugin-pwa', pkg: 'vite-plugin-pwa', url: 'https://vite-pwa-org.netlify.app' },
];
const MIT = (who) => `MIT License\n\nCopyright (c) ${who}\n\nPermission is hereby granted, free of charge, to any person obtaining a copy\nof this software and associated documentation files (the "Software"), to deal\nin the Software without restriction, including without limitation the rights\nto use, copy, modify, merge, publish, distribute, sublicense, and/or sell\ncopies of the Software, and to permit persons to whom the Software is\nfurnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all\ncopies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR\nIMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,\nFITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE\nAUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER\nLIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,\nOUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE\nSOFTWARE.`;
// lil-gui ships inside three.js (examples/jsm/libs) under the MIT license; credited in the menu and README
let out = 'Hoverklipp uses these open-source libraries. Their licenses follow.\n\n';
for (const l of libs) {
  const pj = JSON.parse(readFileSync(`node_modules/${l.pkg}/package.json`, 'utf8'));
  // stats-gl ships without a LICENSE file; its package.json says MIT, so the standard MIT text is used
  let lic;
  try { lic = readFileSync(`node_modules/${l.pkg}/${l.file || 'LICENSE'}`, 'utf8'); }
  catch { if (!l.mit) throw new Error('no LICENSE for ' + l.pkg); lic = MIT(l.mit); }
  out += `${'='.repeat(72)}\n${l.name} ${pj.version} — ${pj.license} — ${l.url}\n${'='.repeat(72)}\n\n${lic.trim()}\n\n`;
}
out += `${'='.repeat(72)}\nSounds: Kenney (kenney.nl) and Freesound contributors, all CC0 1.0 — full list in sfx/CREDITS.txt\n`;
out += `${'='.repeat(72)}\nRider model: Universal Base Characters by Quaternius — CC0 1.0 — https://quaternius.com\nRider kick-off motion: Universal Animation Library by Quaternius — CC0 1.0 — https://quaternius.com\n`;
out += `${'='.repeat(72)}\nMap data © OpenStreetMap contributors, ODbL — https://www.openstreetmap.org/copyright\nElevation: Terrain Tiles (Mapzen / AWS Open Data) — https://registry.opendata.aws/terrain-tiles/\n`;
mkdirSync('public', { recursive: true });
writeFileSync('public/licenses.txt', out);
console.log('public/licenses.txt written');
