# Hoverklipp

A 3D hoverboard game in the browser, made for the family. The board has razor-sharp edges: the faster you ride, the thicker the things it cuts through — tall grass, bushes, hedges, fences and finally whole trees. Turn an endless field of grass into a living landscape by mowing, sowing in the same sweep and unlocking new species, or ride a generated neighbourhood, a playground full of ramps, or any real place pulled straight from OpenStreetMap with its terrain.

Play: **https://hoverklipp.chandler.se** (the game is in Swedish).

No ads, nothing to buy.

## Features
- Realistic hoverboard physics: hover springs, inertia, air drag, weight on slopes, kick start, carving turns, jumps and spins.
- Cut grass, bushes, hedges, fences and trees; felled trees and cut pieces fly as physics bodies.
- Real places from OpenStreetMap with elevation, sidewalks, houses with roofs and windows, and generated gardens.
- Two edges (Rakblad and Laser), a garage for your board, first and third person, a minimap.
- Record your own tracks with segments and chase best times.

## Development
```
npm install
npm run dev      # Vite dev server
npm test         # Vitest
npm run build    # writes public/licenses.txt, type-checks and builds to dist/
```
Every push to `main` is built and published to GitHub Pages by `.github/workflows/pages.yml`.

Project notes for contributors (and for Claude Code) are in `CLAUDE.md`; rules, constants and data formats in `docs/rules.md`; the roadmap in `docs/plan.md`. The original single-file prototype is kept in `docs/prototyp/`.

## Credits
- Physics: [Rapier](https://rapier.rs) by Dimforge — Apache License 2.0
- 3D rendering: [three.js](https://threejs.org) — MIT License
- Sounds: [Kenney](https://kenney.nl) and [Freesound](https://freesound.org) contributors — CC0 (list in `public/sfx/CREDITS.txt`), played with [howler.js](https://howlerjs.com) — MIT License
- Rider model: Universal Base Characters by [Quaternius](https://quaternius.com) — CC0 (textures removed, coloured by the game; `scripts/rider-asset.mjs` copies it in)
- Kick-off motion: Universal Animation Library by [Quaternius](https://quaternius.com) — CC0 (sprint and jog clips for selected bones, extracted by `scripts/anim-asset.mjs` into `public/models/rider-anim.json`)
- Ambient occlusion and anti-aliasing: [postprocessing](https://github.com/pmndrs/postprocessing) by pmndrs — zlib License; [N8AO](https://github.com/N8python/n8ao) by N8python — CC0
- Camera wall test: [three-mesh-bvh](https://github.com/gkjohnson/three-mesh-bvh) by Garrett Johnson — MIT License
- Tuning panel (?tune=1): [lil-gui](https://github.com/georgealways/lil-gui) — MIT License (ships with three.js)
- Installable app and offline start: [Workbox](https://developer.chrome.com/docs/workbox) via [vite-plugin-pwa](https://vite-pwa-org.netlify.app) — MIT License
- GPU timing in the performance overlay: [stats-gl](https://github.com/RenaudRohlinger/stats-gl) by Renaud Rohlinger — MIT License
- Map data: © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors — ODbL. Place search by [Nominatim](https://nominatim.org), data via the [Overpass API](https://overpass-api.de).
- Elevation: [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) (Mapzen / AWS Open Data)

The full license texts of the bundled libraries ship with the game as `licenses.txt`.
