// A small persistent cache in IndexedDB for things fetched from the network: place searches,
// OSM map data, elevation tiles and shared worlds. Coming back to a place is then instant, and
// the free community servers (Nominatim, Overpass) are asked less often.
//
// Entries expire after their time to live; when the cache grows past MAX_BYTES the oldest-used
// entries are removed. Everything fails soft: without IndexedDB (private mode) it just fetches.

const DB = 'hoverklipp-cache', STORE = 'kv', MAX_BYTES = 120e6;
let dbP = null;

function open() {
  if (dbP) return dbP;
  dbP = new Promise((res) => {
    try {
      const rq = indexedDB.open(DB, 1);
      rq.onupgradeneeded = () => rq.result.createObjectStore(STORE);
      rq.onsuccess = () => res(rq.result);
      rq.onerror = () => res(null);
    } catch { res(null); }
  });
  return dbP;
}
const tx = (db, mode, fn) => new Promise((res) => {
  try { const t = db.transaction(STORE, mode), st = t.objectStore(STORE); const out = fn(st); t.oncomplete = () => res(out && out.result); t.onerror = () => res(undefined); }
  catch { res(undefined); }
});

const sizeOf = (v) => (typeof v === 'string' ? v.length * 2 : v instanceof ArrayBuffer ? v.byteLength : v && v.byteLength ? v.byteLength : JSON.stringify(v ?? null).length * 2);

/** Returns the cached value, or undefined if missing or expired. */
export async function cacheGet(key) {
  const db = await open(); if (!db) return undefined;
  const e = await tx(db, 'readonly', (st) => st.get(key));
  if (!e) return undefined;
  if (e.exp && e.exp < Date.now()) { cacheDel(key); return undefined; }
  if (Date.now() - (e.used || 0) > 3600e3) { e.used = Date.now(); tx(db, 'readwrite', (st) => st.put(e, key)); }
  return e.v;
}
/** Stores a value (string, ArrayBuffer or JSON-able) for ttlDays (0 = no expiry). */
export async function cachePut(key, v, ttlDays = 30) {
  const db = await open(); if (!db) return;
  const now = Date.now();
  await tx(db, 'readwrite', (st) => st.put({ v, exp: ttlDays ? now + ttlDays * 864e5 : 0, used: now, size: sizeOf(v) }, key));
  trim(db);
}
export async function cacheDel(key) { const db = await open(); if (db) await tx(db, 'readwrite', (st) => st.delete(key)); }

let trimming = false;
async function trim(db) {
  if (trimming) return; trimming = true;
  try {
    const all = await new Promise((res) => {
      const out = [];
      try {
        const t = db.transaction(STORE, 'readonly'), cur = t.objectStore(STORE).openCursor();
        cur.onsuccess = () => { const c = cur.result; if (!c) { res(out); return; } out.push({ k: c.key, used: c.value.used || 0, size: c.value.size || 0 }); c.continue(); };
        cur.onerror = () => res(out);
      } catch { res(out); }
    });
    let total = all.reduce((a, e) => a + e.size, 0);
    if (total <= MAX_BYTES) return;
    all.sort((a, b) => a.used - b.used);
    for (const e of all) { if (total <= MAX_BYTES * 0.8) break; await cacheDel(e.k); total -= e.size; }
  } finally { trimming = false; }
}

/** cached(key, ttlDays, producer): returns the cached value or runs producer() and stores its result. */
export async function cached(key, ttlDays, producer) {
  const hit = await cacheGet(key);
  if (hit !== undefined) return hit;
  const v = await producer();
  if (v !== undefined && v !== null) cachePut(key, v, ttlDays);
  return v;
}
