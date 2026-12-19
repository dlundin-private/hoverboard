// Real places: search (Nominatim), map data (Overpass) and elevation (AWS Terrarium tiles).
// Follows the terms of use: one request at a time, only when the player asks for it, and
// the browser sends the page address as Referer. The result is stored locally so that
// the same place is not fetched again.

import { cached } from '../net/cache.js';

const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
// The main server first (answers quickly with 502 when it is full), then mirrors.
const OVERPASS = [
  'https://overpass-api.de/api/interpreter',
  'https://z.overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];
const TERRARIUM = (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;

/** Searches for places. Returns [{name, lat, lon}] */
export async function searchPlace(q) {
  const u = `${NOMINATIM}?format=jsonv2&limit=6&accept-language=sv&q=${encodeURIComponent(q)}`;
  // searches are kept for 30 days (Nominatim asks clients to cache)
  const a = await cached('nom:' + q.trim().toLowerCase(), 30, async () => {
    const r = await fetch(u);
    if (!r.ok) throw new Error('Sökningen svarade inte');
    return r.json();
  });
  return a.map((p) => ({ name: p.display_name, short: p.name || p.display_name.split(',')[0], lat: +p.lat, lon: +p.lon }));
}

/** Meters per degree for a latitude (same as osmToWorld). */
export function metersPerDeg(lat0) {
  return { kx: Math.cos((lat0 * Math.PI) / 180) * 111320, kz: 110540 };
}

/** Fetches OSM data (XML) for a square around lat/lon, half = half the side in meters. */
export async function fetchOSM(lat, lon, half, onStatus) {
  const { kx, kz } = metersPerDeg(lat);
  const s = lat - half / kz, n = lat + half / kz, w = lon - half / kx, e = lon + half / kx;
  const bb = `${s.toFixed(6)},${w.toFixed(6)},${n.toFixed(6)},${e.toFixed(6)}`;
  const q = `[out:xml][timeout:60];
(
  way["highway"](${bb});
  way["building"](${bb});
  way["barrier"~"^(hedge|fence|guard_rail|wall|city_wall)$"](${bb});
  way["landuse"](${bb});
  way["leisure"](${bb});
  way["natural"](${bb});
  way["amenity"="parking"](${bb});
  way["waterway"="riverbank"](${bb});
  relation["type"="multipolygon"]["landuse"](${bb});
  relation["type"="multipolygon"]["leisure"](${bb});
  relation["type"="multipolygon"]["natural"](${bb});
  relation["type"="multipolygon"]["building"](${bb});
  node["natural"="tree"](${bb});
  node["addr:housenumber"](${bb});
);
(._;>;);
out body;`;
  // map data is kept for 30 days: the same place is then built without asking Overpass again
  return cached('osm:v1:' + bb, 30, () => fetchOverpass(q, [s, w, n, e], onStatus));
}

async function fetchOverpass(q, bounds, onStatus) {
  // The servers are often full: try them all, then wait longer and longer (2, 4, 8, 16 s) and try again.
  let last = null;
  for (let round = 0; round < 4; round++) {
    if (round) {
      const wait = 5 * 2 ** (round - 1); // 5, 10, 20 s
      onStatus && onStatus(`Kartservern är upptagen, försöker igen om ${wait} s…`);
      await new Promise((r) => setTimeout(r, wait * 1000));
    }
    for (const url of OVERPASS) {
      try {
        onStatus && onStatus('Hämtar kartan från ' + new URL(url).host + '… (kan ta en halv minut)');
        const ac = new AbortController(), tm = setTimeout(() => ac.abort(), 75000);
        const r = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: ac.signal }).finally(() => clearTimeout(tm));
        if (!r.ok) { last = new Error(r.status === 429 ? 'för många hämtningar just nu, vänta en minut' : 'kartservern svarade ' + r.status); continue; }
        const txt = await r.text();
        if (!/<osm[\s>]/.test(txt)) { last = new Error('Kartservern gav ett felmeddelande'); continue; }
        return { txt, bounds };
      } catch (e) { last = e; }
    }
  }
  throw last || new Error('Kartan kunde inte hämtas');
}

// ---------- elevation

const tileCache = new Map();
async function tile(z, x, y) {
  const k = `${z}/${x}/${y}`;
  if (tileCache.has(k)) return tileCache.get(k);
  const p = (async () => {
    // the PNG tiles are kept for a year: elevation does not change
    const buf = await cached('ter:' + k, 365, async () => {
      const r = await fetch(TERRARIUM(z, x, y));
      if (!r.ok) throw new Error('Höjdrutan saknas');
      return r.arrayBuffer();
    });
    const bmp = await createImageBitmap(new Blob([buf], { type: 'image/png' }));
    const c = new OffscreenCanvas(256, 256), g = c.getContext('2d');
    g.drawImage(bmp, 0, 0);
    const d = g.getImageData(0, 0, 256, 256).data, h = new Float32Array(256 * 256);
    // black pixels are 'no data' in Terrarium tiles: keep them out instead of reading -32768 m
    for (let i = 0; i < h.length; i++) h[i] = d[i * 4] || d[i * 4 + 1] || d[i * 4 + 2] ? d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768 : NaN;
    return h;
  })();
  tileCache.set(k, p);
  return p;
}

/**
 * Height grid in game meters around lat0/lon0.
 * Returns {s, x0, z0, nx, nz, h: number[] (decimeters, relative to the center)}.
 */
export async function fetchTerrain(lat0, lon0, minX, maxX, minZ, maxZ, step = 5, zoom = 14) {
  const { kx, kz } = metersPerDeg(lat0);
  const nx = Math.floor((maxX - minX) / step) + 1, nz = Math.floor((maxZ - minZ) / step) + 1;
  const N = 256 * 2 ** zoom;
  const px = (lon) => ((lon + 180) / 360) * N;
  const py = (lat) => { const f = (lat * Math.PI) / 180; return ((1 - Math.log(Math.tan(f) + 1 / Math.cos(f)) / Math.PI) / 2) * N; };
  // which tiles are needed
  const need = new Set();
  const corners = [[minX, minZ], [maxX, minZ], [minX, maxZ], [maxX, maxZ]];
  let tx0 = 1e9, tx1 = -1e9, ty0 = 1e9, ty1 = -1e9;
  for (const [x, z] of corners) {
    const lon = lon0 + x / kx, lat = lat0 - z / kz;
    const tx = Math.floor(px(lon) / 256), ty = Math.floor(py(lat) / 256);
    tx0 = Math.min(tx0, tx); tx1 = Math.max(tx1, tx); ty0 = Math.min(ty0, ty); ty1 = Math.max(ty1, ty);
  }
  for (let ty = ty0 - 1; ty <= ty1 + 1; ty++) for (let tx = tx0 - 1; tx <= tx1 + 1; tx++) need.add(tx + ',' + ty);
  const tiles = new Map();
  await Promise.all([...need].map(async (k) => {
    const [tx, ty] = k.split(',').map(Number);
    try { tiles.set(k, await tile(zoom, tx, ty)); } catch { /* outside coverage: flat */ }
  }));
  const sample = (fx, fy) => {
    const tx = Math.floor(fx / 256), ty = Math.floor(fy / 256), t = tiles.get(tx + ',' + ty);
    if (!t) return NaN;
    const ix = Math.min(255, Math.max(0, Math.floor(fx - tx * 256))), iy = Math.min(255, Math.max(0, Math.floor(fy - ty * 256)));
    return t[iy * 256 + ix];
  };
  const bil = (fx, fy) => {
    const x0 = Math.floor(fx - 0.5), y0 = Math.floor(fy - 0.5), ax = fx - 0.5 - x0, ay = fy - 0.5 - y0;
    const v = [sample(x0, y0), sample(x0 + 1, y0), sample(x0, y0 + 1), sample(x0 + 1, y0 + 1)], w = [(1 - ax) * (1 - ay), ax * (1 - ay), (1 - ax) * ay, ax * ay];
    let sum = 0, ws = 0; for (let k = 0; k < 4; k++) if (!Number.isNaN(v[k])) { sum += v[k] * w[k]; ws += w[k]; }
    return ws > 0 ? sum / ws : NaN;
  };
  let h = new Float32Array(nx * nz);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const x = minX + i * step, z = minZ + j * step;
    // raw heights, below sea level too: the game flattens the sea where OSM coastlines say there is sea
    h[j * nx + i] = bil(px(lon0 + x / kx), py(lat0 - z / kz));
  }
  // fill gaps (no data) from their neighbours, a few rings at a time
  for (let pass = 0; pass < 40; pass++) {
    let missing = 0; const o = h.slice();
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const k = j * nx + i; if (!Number.isNaN(h[k])) continue; missing++;
      let s2 = 0, n2 = 0; for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii >= nx || jj >= nz) continue; const v = h[jj * nx + ii]; if (!Number.isNaN(v)) { s2 += v; n2++; } }
      if (n2) o[k] = s2 / n2;
    }
    h = o; if (!missing) break;
  }
  for (let k = 0; k < h.length; k++) if (Number.isNaN(h[k])) h[k] = 0;
  // North of 60° the tiles come from ArcticDEM, a surface model: forest canopy and big buildings
  // show up as 20-35 m high bumps. A grey-scale opening (min filter, then max filter) over
  // about 150 m removes bumps narrower than that and keeps slopes and broad hills.
  if (Math.abs(lat0) > 59.5) {
    const r = Math.max(2, Math.round(75 / step));
    const pass = (src, fn, alongX) => {
      const o = new Float32Array(src.length);
      for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
        let v = src[j * nx + i];
        for (let d = -r; d <= r; d++) {
          const ii = alongX ? i + d : i, jj = alongX ? j : j + d;
          if (ii < 0 || jj < 0 || ii >= nx || jj >= nz) continue;
          v = fn(v, src[jj * nx + ii]);
        }
        o[j * nx + i] = v;
      }
      return o;
    };
    h = pass(pass(pass(pass(h, Math.min, true), Math.min, false), Math.max, true), Math.max, false);
  }
  // smooth out the tiles' stair steps (two passes of 3×3)
  for (let pass = 0; pass < 2; pass++) {
    const o = new Float32Array(h.length);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      let s = 0, n = 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii >= nx || jj >= nz) continue; s += h[jj * nx + ii]; n++;
      }
      o[j * nx + i] = s / n;
    }
    h = o;
  }
  const mid = h[Math.floor(nz / 2) * nx + Math.floor(nx / 2)];
  // o = the center's height above sea level (dm), so that sea level can be found again
  return { s: step, x0: minX, z0: minZ, nx, nz, o: Math.round(mid * 10), h: Array.from(h, (v) => Math.round((v - mid) * 10)) };
}
