// Generated tracks that follow the streets like a GPS route, with wilderness legs where roads are few.
//
// Roads: the OSM roads and paths become a graph (shared OSM nodes have the same coordinates, so ways
// meet at junctions). A track is a chain of legs: from where the rider is, pick a destination
// 120-320 m away roughly ahead (no U-turns) and find the way there (A*). Roads already used cost
// extra, so the route does not double back; legs that would be long detours are skipped.
//
// Wilderness: a 10 m grid over the terrain. Houses, water and slopes steeper than about 37° are
// blocked; dense forest costs more than open land (you have to cut through or weave), roads cost
// least. Where the road network is thin (Kläppen) some legs go across country, and when a road leg
// finds nothing it tries a wilderness leg instead. Rings in the wild are sparser and follow the
// route loosely, so a rider can take the road round or cut straight through the trees.
//
// Rings: wherever the route leaves the straight line from the previous ring (5 m on roads, 14 m in
// the wild) and on straights about every 75 m (110 m in the wild).

const SNAP = 0.75;   // m: vertices closer than this are the same junction

/** roads: [[class, width, x, z, x, z, ...], ...]; inside(x, z): whether a point may be used. */
export function buildRoadGraph(roads, inside) {
  const nodes = [], index = new Map();
  const key = (x, z) => Math.round(x / SNAP) + ',' + Math.round(z / SNAP);
  const node = (x, z) => {
    const k = key(x, z); let i = index.get(k);
    if (i === undefined) { i = nodes.length; nodes.push({ x, z, adj: [], ok: inside(x, z) }); index.set(k, i); }
    return i;
  };
  let length = 0;
  for (const r of roads) {
    const cls = String(r[0] || 'p');
    if (cls === 's') continue;                          // steps
    const drive = cls[0] === 'r', p = r.slice(2);
    let prev = -1;
    for (let i = 0; i + 1 < p.length; i += 2) {
      const n = node(p[i], p[i + 1]);
      if (prev >= 0 && prev !== n) {
        const a = nodes[prev], b = nodes[n], len = Math.hypot(b.x - a.x, b.z - a.z);
        a.adj.push({ to: n, len, drive }); b.adj.push({ to: prev, len, drive });
        if (a.ok && b.ok) length += len;
      }
      prev = n;
    }
  }
  return { nodes, length };
}

// a small binary heap on [cost, id]
function heap() {
  const a = [];
  return {
    get size() { return a.length; },
    push(c, id) { a.push([c, id]); let i = a.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } },
    pop() { const top = a[0], last = a.pop(); if (a.length) { a[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < a.length && a[l][0] < a[m][0]) m = l; if (r < a.length && a[r][0] < a[m][0]) m = r; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; } } return top; },
  };
}

// A* on the road graph; cost = length, paths a little dearer than roads, used edges much dearer
function aStarRoads(g, s, t, used) {
  const N = g.nodes, tn = N[t], open = heap(), gs = new Map([[s, 0]]), came = new Map(), done = new Set();
  open.push(Math.hypot(N[s].x - tn.x, N[s].z - tn.z), s);
  while (open.size) {
    const [, c] = open.pop();
    if (done.has(c)) continue;
    if (c === t) { const path = [c]; let k = c; while (came.has(k)) { k = came.get(k); path.push(k); } return path.reverse(); }
    done.add(c); if (done.size > 8000) break;
    for (const e of N[c].adj) {
      if (done.has(e.to) || !N[e.to].ok) continue;
      const ek = c < e.to ? c + ':' + e.to : e.to + ':' + c;
      const g2 = gs.get(c) + e.len * (e.drive ? 1 : 1.15) * (used.has(ek) ? 6 : 1);
      if (g2 < (gs.get(e.to) ?? Infinity)) { gs.set(e.to, g2); came.set(e.to, c); open.push(g2 + Math.hypot(N[e.to].x - tn.x, N[e.to].z - tn.z), e.to); }
    }
  }
  return null;
}

/**
 * Terrain grid for wilderness legs. f: {blocked(x,z), forest(x,z) 0..1, road(x,z), height(x,z)}.
 * Returns {path(ax,az,bx,bz) -> [{x,z}] | null, ok(x,z), forestShare} or null if too little is passable.
 */
export function buildWildGrid(b, f, cell = 10) {
  const nx = Math.max(2, Math.floor((b.maxX - b.minX) / cell)), nz = Math.max(2, Math.floor((b.maxZ - b.minZ) / cell));
  const cost = new Float32Array(nx * nz), hgt = new Float32Array(nx * nz);
  let open = 0, forest = 0;
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const x = b.minX + (i + 0.5) * cell, z = b.minZ + (j + 0.5) * cell, k = j * nx + i;
    hgt[k] = f.height(x, z);
    if (f.blocked(x, z)) { cost[k] = Infinity; continue; }
    const fo = f.forest(x, z); if (fo > 0.3) forest++;
    cost[k] = f.road(x, z) ? 0.8 : 1 + fo * 0.8; open++;
  }
  if (open < nx * nz * 0.2) return null;
  const at = (x, z) => { const i = Math.floor((x - b.minX) / cell), j = Math.floor((z - b.minZ) / cell); return i < 0 || j < 0 || i >= nx || j >= nz ? -1 : j * nx + i; };
  const centre = (k) => ({ x: b.minX + ((k % nx) + 0.5) * cell, z: b.minZ + (Math.floor(k / nx) + 0.5) * cell });
  const nearestOpen = (k) => { if (k >= 0 && cost[k] < Infinity) return k; const i0 = k % nx, j0 = Math.floor(k / nx); for (let r = 1; r < 4; r++) for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) { const i = i0 + di, j = j0 + dj; if (i < 0 || j < 0 || i >= nx || j >= nz) continue; if (cost[j * nx + i] < Infinity) return j * nx + i; } return -1; };
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  return {
    forestShare: forest / Math.max(1, open),
    ok: (x, z) => { const k = at(x, z); return k >= 0 && cost[k] < Infinity; },
    path(ax, az, bx, bz) {
      const s = nearestOpen(at(ax, az)), t = nearestOpen(at(bx, bz)); if (s < 0 || t < 0) return null;
      const ti = t % nx, tj = Math.floor(t / nx), h = (k) => Math.hypot((k % nx) - ti, Math.floor(k / nx) - tj) * cell * 0.8;
      const open2 = heap(), gs = new Map([[s, 0]]), came = new Map(), done = new Set();
      open2.push(h(s), s);
      while (open2.size) {
        const [, c] = open2.pop();
        if (done.has(c)) continue;
        if (c === t) { const out = [c]; let k = c; while (came.has(k)) { k = came.get(k); out.push(k); } return out.reverse().map(centre); }
        done.add(c); if (done.size > 12000) break;
        const ci = c % nx, cj = Math.floor(c / nx);
        for (const [di, dj] of DIRS) {
          const i = ci + di, j = cj + dj; if (i < 0 || j < 0 || i >= nx || j >= nz) continue;
          const k = j * nx + i; if (done.has(k) || cost[k] === Infinity) continue;
          const d = cell * (di && dj ? Math.SQRT2 : 1), grade = Math.abs(hgt[k] - hgt[c]) / d;
          if (grade > 0.75) continue;                                          // too steep to ride up or down safely
          const g2 = gs.get(c) + d * (cost[c] + cost[k]) / 2 * (1 + 3 * Math.max(0, grade - 0.15));
          if (g2 < (gs.get(k) ?? Infinity)) { gs.set(k, g2); came.set(k, c); open2.push(g2 + h(k), k); }
        }
      }
      return null;
    },
  };
}

const angle = (ax, az, bx, bz) => Math.abs(Math.atan2(ax * bz - az * bx, ax * bx + az * bz));
const plen = (p) => { let l = 0; for (let i = 1; i < p.length; i++) l += Math.hypot(p[i].x - p[i - 1].x, p[i].z - p[i - 1].z); return l; };

/**
 * Returns (rand, legs) => {start, route, length, wild} or null; legs sets the length (about 110 m per
 * leg). wild (optional, from buildWildGrid) enables wilderness legs; wildShare is how often a leg goes
 * across country on purpose (0 where the streets are dense).
 */
export function makeRouteGen(g, wild = null, wildShare = 0) {
  const N = g.nodes;
  const starts = N.map((n, i) => i).filter((i) => N[i].ok && N[i].adj.length > 0 && N[i].adj.some((e) => e.drive));
  const anyStarts = starts.length ? starts : N.map((n, i) => i).filter((i) => N[i].ok && N[i].adj.length > 0);
  if (anyStarts.length < 4 && !wild) return null;
  const LADDER = [[120, 320, 1.75, 1.9], [70, 420, 2.2, 2.3], [40, 500, 2.6, 2.8]];

  const nearestNode = (x, z, max) => { let b = -1, bd = max; for (const i of anyStarts) { const d = Math.hypot(N[i].x - x, N[i].z - z); if (d < bd) { bd = d; b = i; } } return b; };

  function roadLeg(rand, cur, hx, hz, used) {
    for (const [dMin, dMax, maxAng, detour] of LADDER) {
      let best = null, bestScore = Infinity;
      for (let tries = 0, n = 0; tries < 80 && n < 8; tries++) {
        const t = anyStarts[Math.floor(rand() * anyStarts.length)], c = N[cur], q = N[t];
        const dx = q.x - c.x, dz = q.z - c.z, d = Math.hypot(dx, dz);
        if (d < dMin || d > dMax || ((hx || hz) && angle(hx, hz, dx, dz) > maxAng)) continue;
        n++;
        const p = aStarRoads(g, cur, t, used); if (!p || p.length < 2) continue;
        const pts = p.map((i) => N[i]), pl = plen(pts);
        if (pl > d * detour) continue;
        if ((hx || hz) && angle(hx, hz, pts[1].x - c.x, pts[1].z - c.z) > 2.3) continue;
        let reuse = 0; for (let i = 1; i < p.length; i++) { const a = p[i - 1], b2 = p[i]; if (used.has(a < b2 ? a + ':' + b2 : b2 + ':' + a)) reuse++; }
        const score = pl / d + reuse * 0.5 + rand() * 0.3;
        if (score < bestScore) { bestScore = score; best = { p, pts, pl }; }
      }
      if (best) return best;
    }
    return null;
  }

  function wildLeg(rand, x, z, hx, hz) {
    for (const [dMin, dMax, maxAng] of LADDER) {
      let best = null, bestScore = Infinity;
      for (let tries = 0, n = 0; tries < 60 && n < 5; tries++) {
        const a = (hx || hz) ? Math.atan2(hx, hz) + (rand() - 0.5) * 2 * maxAng : rand() * Math.PI * 2, d = dMin + rand() * (dMax - dMin);
        const tx = x + Math.sin(a) * d, tz = z + Math.cos(a) * d;
        if (!wild.ok(tx, tz)) continue;
        n++;
        const pts = wild.path(x, z, tx, tz); if (!pts || pts.length < 3) continue;
        const pl = plen(pts); if (pl > d * 1.6) continue;
        const score = pl / d + rand() * 0.3;
        if (score < bestScore) { bestScore = score; best = { pts, pl }; }
      }
      if (best) return best;
    }
    return null;
  }

  return (rand, legs) => {
    const target = legs * 110;
    let keep = null;   // several tries from different starts; keep the one closest to the wanted length
    for (let attempt = 0; attempt < 8; attempt++) {
      let cur = anyStarts.length ? anyStarts[Math.floor(rand() * anyStarts.length)] : -1;
      let x, z;
      if (cur >= 0) { x = N[cur].x; z = N[cur].z; }
      else { for (let t = 0; t < 50; t++) { x = (rand() - 0.5) * 600; z = (rand() - 0.5) * 600; if (wild.ok(x, z)) break; } }
      const pts = [{ x, z, wild: cur < 0 }], used = new Set();
      let len = 0, wildLen = 0, hx = 0, hz = 0;
      for (let leg = 0; leg < 30 && len < target; leg++) {
        let res = null, isWild = false;
        if (cur >= 0 && !(wild && rand() < wildShare)) res = roadLeg(rand, cur, hx, hz, used);
        if (!res && wild) { res = wildLeg(rand, x, z, hx, hz); isWild = !!res; }
        if (!res && cur >= 0 && wild) res = roadLeg(rand, cur, hx, hz, used);   // wild tried first and failed
        if (!res) break;
        if (isWild) {
          for (let i = 1; i < res.pts.length; i++) pts.push({ ...res.pts[i], wild: true });
          wildLen += res.pl;
          const e = res.pts[res.pts.length - 1]; x = e.x; z = e.z;
          // back on the streets if a road is close by
          cur = nearestNode(x, z, 35);
          if (cur >= 0) { pts.push({ x: N[cur].x, z: N[cur].z, wild: true }); x = N[cur].x; z = N[cur].z; }
          const q = res.pts[Math.max(0, res.pts.length - 4)]; hx = e.x - q.x; hz = e.z - q.z;
        } else {
          for (let i = 1; i < res.p.length; i++) { const a = res.p[i - 1], b = res.p[i]; used.add(a < b ? a + ':' + b : b + ':' + a); pts.push({ x: N[b].x, z: N[b].z, wild: false }); }
          cur = res.p[res.p.length - 1]; x = N[cur].x; z = N[cur].z;
          const q = res.pts[Math.max(0, res.pts.length - 3)]; hx = x - q.x; hz = z - q.z;
        }
        len += res.pl;
      }
      if (len < Math.min(250, target * 0.5) || pts.length < 3) continue;
      const out = { start: { x: pts[0].x, z: pts[0].z }, route: ringsAlong(pts), length: Math.round(len), wild: Math.round(wildLen) };
      if (!keep || Math.abs(len - target) < Math.abs(keep.length - target)) keep = out;
      if (len >= target * 0.85) break;
    }
    return keep;
  };
}

// rings along the route: wherever it leaves the straight line from the previous ring by more than the
// tolerance (so riding ring to ring follows the street), and on straights at the given spacing
function ringsAlong(pts) {
  const P = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], L = Math.hypot(b.x - a.x, b.z - a.z), n = Math.max(1, Math.ceil(L / 8));
    for (let k = 1; k <= n; k++) P.push({ x: a.x + (b.x - a.x) * k / n, z: a.z + (b.z - a.z) * k / n, wild: b.wild });
  }
  const out = []; let last = P[0], li = 0;
  const off = (a, b, p) => { const dx = b.x - a.x, dz = b.z - a.z, L = Math.hypot(dx, dz) || 1; return Math.abs((p.x - a.x) * dz - (p.z - a.z) * dx) / L; };
  for (let i = 1; i < P.length; i++) {
    const w = P[i].wild, tol = w ? 14 : 5, gap = w ? 110 : 75;
    const d = Math.hypot(P[i].x - last.x, P[i].z - last.z);
    let bend = false; for (let k = li + 1; k < i; k++) if (off(last, P[i], P[k]) > tol) { bend = true; break; }
    if (bend && i - 1 > li) { out.push(P[i - 1]); last = P[i - 1]; li = i - 1; continue; }
    if (d >= gap) { out.push(P[i]); last = P[i]; li = i; }
  }
  const end = P[P.length - 1];
  if (!out.length || Math.hypot(out[out.length - 1].x - end.x, out[out.length - 1].z - end.z) > 20) out.push(end); else out[out.length - 1] = end;
  const res = []; for (const p of out) if (!res.length || Math.hypot(p.x - res[res.length - 1].x, p.z - res[res.length - 1].z) > 12) res.push(p);
  return res.map((p) => ({ x: Math.round(p.x * 100) / 100, z: Math.round(p.z * 100) / 100 }));
}
