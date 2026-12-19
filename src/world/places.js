// Riktiga platser: sök (Nominatim), kartdata (Overpass) och höjd (AWS Terrarium-rutor).
// Följer användarvillkoren: en fråga i taget, bara när spelaren ber om det, och
// webbläsaren skickar sidans adress som Referer. Resultatet sparas lokalt så att
// samma plats inte hämtas igen.

const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
// Huvudservern först (svarar snabbt med 502 när den är full), sedan speglar.
const OVERPASS = [
  'https://overpass-api.de/api/interpreter',
  'https://z.overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];
const TERRARIUM = (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;

/** Söker platser. Returnerar [{name, lat, lon}] */
export async function searchPlace(q) {
  const u = `${NOMINATIM}?format=jsonv2&limit=6&accept-language=sv&q=${encodeURIComponent(q)}`;
  const r = await fetch(u);
  if (!r.ok) throw new Error('Sökningen svarade inte');
  const a = await r.json();
  return a.map((p) => ({ name: p.display_name, short: p.name || p.display_name.split(',')[0], lat: +p.lat, lon: +p.lon }));
}

/** Meter per grad för en latitud (samma som osmToWorld). */
export function metersPerDeg(lat0) {
  return { kx: Math.cos((lat0 * Math.PI) / 180) * 111320, kz: 110540 };
}

/** Hämtar OSM-data (XML) för en ruta runt lat/lon, half = halva sidan i meter. */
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
);
(._;>;);
out body;`;
  // Servrarna är ofta fulla: prova alla, vänta sedan allt längre (2, 4, 8, 16 s) och försök igen.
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
        return { txt, bounds: [s, w, n, e] };
      } catch (e) { last = e; }
    }
  }
  throw last || new Error('Kartan kunde inte hämtas');
}

// ---------- höjd

const tileCache = new Map();
async function tile(z, x, y) {
  const k = `${z}/${x}/${y}`;
  if (tileCache.has(k)) return tileCache.get(k);
  const p = (async () => {
    const r = await fetch(TERRARIUM(z, x, y));
    if (!r.ok) throw new Error('Höjdrutan saknas');
    const bmp = await createImageBitmap(await r.blob());
    const c = new OffscreenCanvas(256, 256), g = c.getContext('2d');
    g.drawImage(bmp, 0, 0);
    const d = g.getImageData(0, 0, 256, 256).data, h = new Float32Array(256 * 256);
    for (let i = 0; i < h.length; i++) h[i] = d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768;
    return h;
  })();
  tileCache.set(k, p);
  return p;
}

/**
 * Höjdrutnät i spelets meter runt lat0/lon0.
 * Returnerar {s, x0, z0, nx, nz, h: number[] (decimeter, relativt mitten)}.
 */
export async function fetchTerrain(lat0, lon0, minX, maxX, minZ, maxZ, step = 5, zoom = 14) {
  const { kx, kz } = metersPerDeg(lat0);
  const nx = Math.floor((maxX - minX) / step) + 1, nz = Math.floor((maxZ - minZ) / step) + 1;
  const N = 256 * 2 ** zoom;
  const px = (lon) => ((lon + 180) / 360) * N;
  const py = (lat) => { const f = (lat * Math.PI) / 180; return ((1 - Math.log(Math.tan(f) + 1 / Math.cos(f)) / Math.PI) / 2) * N; };
  // vilka rutor behövs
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
    try { tiles.set(k, await tile(zoom, tx, ty)); } catch { /* utanför täckning: platt */ }
  }));
  const sample = (fx, fy) => {
    const tx = Math.floor(fx / 256), ty = Math.floor(fy / 256), t = tiles.get(tx + ',' + ty);
    if (!t) return 0;
    const ix = Math.min(255, Math.max(0, Math.floor(fx - tx * 256))), iy = Math.min(255, Math.max(0, Math.floor(fy - ty * 256)));
    return t[iy * 256 + ix];
  };
  const bil = (fx, fy) => {
    const x0 = Math.floor(fx - 0.5), y0 = Math.floor(fy - 0.5), ax = fx - 0.5 - x0, ay = fy - 0.5 - y0;
    const a = sample(x0, y0), b = sample(x0 + 1, y0), c = sample(x0, y0 + 1), d = sample(x0 + 1, y0 + 1);
    return a * (1 - ax) * (1 - ay) + b * ax * (1 - ay) + c * (1 - ax) * ay + d * ax * ay;
  };
  let h = new Float32Array(nx * nz);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const x = minX + i * step, z = minZ + j * step;
    // havsdjup räknas inte: havet ligger vid havsytan
    h[j * nx + i] = Math.max(-0.5, bil(px(lon0 + x / kx), py(lat0 - z / kz)));
  }
  // jämna ut rutornas trappsteg (två varv 3×3)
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
  // o = mittens höjd över havet (dm), så att havsytan kan hittas igen
  return { s: step, x0: minX, z0: minZ, nx, nz, o: Math.round(mid * 10), h: Array.from(h, (v) => Math.round((v - mid) * 10)) };
}
