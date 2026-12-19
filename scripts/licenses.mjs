// Collects the license texts of the bundled third-party libraries into
// public/licenses.txt, which ships with the build (Apache-2.0 and MIT require it).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const libs = [
  { name: 'three.js', pkg: 'three', url: 'https://threejs.org' },
  { name: 'Rapier (rapier3d-compat)', pkg: '@dimforge/rapier3d-compat', url: 'https://rapier.rs' },
  { name: 'supabase-js', pkg: '@supabase/supabase-js', url: 'https://supabase.com' },
];
let out = 'Hoverklipp uses these open-source libraries. Their licenses follow.\n\n';
for (const l of libs) {
  const pj = JSON.parse(readFileSync(`node_modules/${l.pkg}/package.json`, 'utf8'));
  const lic = readFileSync(`node_modules/${l.pkg}/LICENSE`, 'utf8');
  out += `${'='.repeat(72)}\n${l.name} ${pj.version} — ${pj.license} — ${l.url}\n${'='.repeat(72)}\n\n${lic.trim()}\n\n`;
}
out += `${'='.repeat(72)}\nMap data © OpenStreetMap contributors, ODbL — https://www.openstreetmap.org/copyright\nElevation: Terrain Tiles (Mapzen / AWS Open Data) — https://registry.opendata.aws/terrain-tiles/\n`;
mkdirSync('public', { recursive: true });
writeFileSync('public/licenses.txt', out);
console.log('public/licenses.txt written');
