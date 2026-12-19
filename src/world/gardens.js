// Fills in what OpenStreetMap almost never has: plots around houses with hedges and
// fences, bushes, trees and tall grass in the gardens, and sparser grass on open ground.
//
// Method: a 2 m grid marks streets, houses and anything else that is occupied. Each
// house spreads out over free ground (breadth-first, stopped by streets) so that
// the nearest house owns each cell. The plot then becomes a rectangle aligned with the house
// that grows as far as the house owns the ground. Everything is randomized with the world seed.

const CELL = 2;
const FREE = 0, ROAD = 1, BLD = 2, BLOCK = 3;

/**
 * B: the world builder (line, tree, bush, bed, rectFree, regions, R, rnd).
 * ctx: {minX,maxX,minZ,maxZ, roads: [[half width, x0,z0,x1,z1,...]], blds: [{p, bb, area, h}],
 *       blocked: [{p, bb}], isSea(x,z), pip}
 * Returns {plots, plotA, fieldA} where plots/fields are grass areas to add.
 */
export function fillGardens(B, ctx) {
  const { minX, maxX, minZ, maxZ, pip } = ctx;
  const nx = Math.ceil((maxX - minX) / CELL) + 1, nz = Math.ceil((maxZ - minZ) / CELL) + 1;
  const kind = new Uint8Array(nx * nz), owner = new Int32Array(nx * nz).fill(-1), dist = new Float32Array(nx * nz).fill(1e9);
  const ci = (x) => Math.floor((x - minX) / CELL), cj = (z) => Math.floor((z - minZ) / CELL);
  const cx = (i) => minX + (i + 0.5) * CELL, cz = (j) => minZ + (j + 0.5) * CELL;
  const at = (x, z) => { const i = ci(x), j = cj(z); return i < 0 || j < 0 || i >= nx || j >= nz ? -1 : j * nx + i; };

  // streets (with sidewalk/ditch)
  for (const r of ctx.roads) {
    const hw = r[0] + 1.5;
    for (let k = 1; k + 3 < r.length; k += 2) {
      const ax = r[k], az = r[k + 1], bx = r[k + 2], bz = r[k + 3], L = Math.hypot(bx - ax, bz - az);
      for (let s = 0; s <= L; s += CELL * 0.5) {
        const px = ax + ((bx - ax) * s) / (L || 1), pz = az + ((bz - az) * s) / (L || 1);
        for (let j = cj(pz - hw); j <= cj(pz + hw); j++) for (let i = ci(px - hw); i <= ci(px + hw); i++) {
          if (i < 0 || j < 0 || i >= nx || j >= nz) continue;
          if (Math.hypot(cx(i) - px, cz(j) - pz) <= hw) kind[j * nx + i] = ROAD;
        }
      }
    }
  }
  // houses and occupied areas (water, parking, pitches, forest)
  const stamp = (p, bb, val, pad) => {
    for (let j = Math.max(0, cj(bb.z0 - pad)); j <= Math.min(nz - 1, cj(bb.z1 + pad)); j++)
      for (let i = Math.max(0, ci(bb.x0 - pad)); i <= Math.min(nx - 1, ci(bb.x1 + pad)); i++) {
        const k = j * nx + i; if (kind[k] === ROAD) continue;
        if (pip(p, cx(i), cz(j))) kind[k] = val;
      }
  };
  for (const b of ctx.blds) stamp(b.p, b.bb, BLD, 0);
  for (const a of ctx.blocked) stamp(a.p, a.bb, BLOCK, 0);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) if (kind[j * nx + i] === FREE && ctx.isSea(cx(i), cz(j))) kind[j * nx + i] = BLOCK;

  // houses: small and medium-sized residential buildings
  const houses = ctx.blds.filter((b) => b.area >= 45 && b.area <= 400 && b.h <= 10);
  // breadth-first from all houses at once; max 26 m from the house
  const q = new Int32Array(nx * nz); let qh = 0, qt = 0;
  houses.forEach((b, id) => {
    for (let j = Math.max(0, cj(b.bb.z0)); j <= Math.min(nz - 1, cj(b.bb.z1)); j++)
      for (let i = Math.max(0, ci(b.bb.x0)); i <= Math.min(nx - 1, ci(b.bb.x1)); i++) {
        const k = j * nx + i; if (kind[k] !== BLD || owner[k] >= 0) continue;
        if (!pip(b.p, cx(i), cz(j))) continue;
        owner[k] = id; dist[k] = 0; q[qt++] = k;
      }
  });
  while (qh < qt) {
    const k = q[qh++], i = k % nx, j = (k - i) / nx, d = dist[k] + CELL;
    if (d > 26) continue;
    const nb = [i > 0 ? k - 1 : -1, i < nx - 1 ? k + 1 : -1, j > 0 ? k - nx : -1, j < nz - 1 ? k + nx : -1];
    for (const n of nb) {
      if (n < 0 || owner[n] >= 0 || kind[n] !== FREE) continue;
      owner[n] = owner[k]; dist[n] = d; q[qt++] = n;
    }
  }

  const { R, rnd } = B;
  const plots = []; let plotA = 0;
  const ownerAt = (x, z) => { const k = at(x, z); return k < 0 ? -2 : kind[k] === ROAD ? -3 : owner[k]; };

  houses.forEach((b, id) => {
    // the house's orientation: the longest edge
    const p = b.p; let best = 0, ang = 0, gx = 0, gz = 0;
    for (let k = 0; k < p.length; k += 2) {
      const ax = p[k], az = p[k + 1], bx = p[(k + 2) % p.length], bz = p[(k + 3) % p.length], L = Math.hypot(bx - ax, bz - az);
      if (L > best) { best = L; ang = Math.atan2(bz - az, bx - ax); }
      gx += ax; gz += az;
    }
    gx /= p.length / 2; gz /= p.length / 2;
    const ux = Math.cos(ang), uz = Math.sin(ang), vx = -uz, vz = ux;
    let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
    for (let k = 0; k < p.length; k += 2) {
      const dx = p[k] - gx, dz = p[k + 1] - gz, u = dx * ux + dz * uz, v = dx * vx + dz * vz;
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    }
    const W = (u, v) => [gx + ux * u + vx * v, gz + uz * u + vz * v];
    // grow in each direction as long as the house owns the ground
    const ext = [u0, u1, v0, v1], why = ['open', 'open', 'open', 'open'], who = [-1, -1, -1, -1];
    for (let side = 0; side < 4; side++) {
      const alongU = side >= 2, sgn = side % 2 ? 1 : -1;
      for (let d = 1; d <= 24; d += 1) {
        const pos = ext[side] + sgn * 1;
        let own = 0, n = 0, road = 0; const other = new Map();
        const a0 = alongU ? ext[0] : ext[2], a1 = alongU ? ext[1] : ext[3];
        for (let t = 0; t <= 6; t++) {
          const a = a0 + ((a1 - a0) * t) / 6;
          const [x, z] = alongU ? W(a, pos) : W(pos, a);
          const o = ownerAt(x, z); n++;
          if (o === id) own++; else if (o === -3) road++; else if (o >= 0) other.set(o, (other.get(o) || 0) + 1);
        }
        if (own / n >= 0.6) { ext[side] = pos; continue; }
        if (road >= 2) why[side] = 'road';
        else if (other.size) { why[side] = 'nb'; who[side] = [...other.entries()].sort((a, b) => b[1] - a[1])[0][0]; }
        break;
      }
    }
    const [eu0, eu1, ev0, ev1] = ext;
    if (eu1 - eu0 < (u1 - u0) + 3 || ev1 - ev0 < (v1 - v0) + 3) return; // too cramped for a garden
    const c = [W(eu0, ev0), W(eu1, ev0), W(eu1, ev1), W(eu0, ev1)];
    const poly = [c[0][0], c[0][1], c[1][0], c[1][1], c[2][0], c[2][1], c[3][0], c[3][1]];
    const area = (eu1 - eu0) * (ev1 - ev0) - (u1 - u0) * (v1 - v0);
    plotA += area;
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (const [x, z] of c) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    plots.push({ poly, bb: { x0, x1, z0, z1 } });

    // boundaries: side 0 = u0 (edge c0–c3), 1 = u1 (c1–c2), 2 = v0 (c0–c1), 3 = v1 (c3–c2)
    const edges = [[c[0], c[3]], [c[1], c[2]], [c[0], c[1]], [c[3], c[2]]];
    const style = rnd(); // same style around the whole plot
    for (let side = 0; side < 4; side++) {
      if (why[side] === 'nb' && who[side] < id) continue; // the neighbor builds the shared boundary
      const r = rnd();
      let k = null;
      if (why[side] === 'road') k = style < 0.5 ? 'hedge' : style < 0.85 ? 'fence' : null;
      else k = r < 0.45 ? 'hedge' : r < 0.85 ? 'fence' : null;
      if (!k) continue;
      const [a, bq] = edges[side];
      if (why[side] === 'road') {
        // driveway: a 3.5 m gap
        const L = Math.hypot(bq[0] - a[0], bq[1] - a[1]); if (L < 8) { B.line(k, a[0], a[1], bq[0], bq[1]); continue; }
        const g0 = R(0.15, 0.85 - 3.5 / L), g1 = g0 + 3.5 / L;
        B.line(k, a[0], a[1], a[0] + (bq[0] - a[0]) * g0, a[1] + (bq[1] - a[1]) * g0);
        B.line(k, a[0] + (bq[0] - a[0]) * g1, a[1] + (bq[1] - a[1]) * g1, bq[0], bq[1]);
      } else B.line(k, a[0], a[1], bq[0], bq[1]);
    }
    // contents: bushes along the edges, trees at the back, sometimes a flower bed
    const inPlot = (m) => { const u = R(eu0 + m, eu1 - m), v = R(ev0 + m, ev1 - m); return { u, v, xy: W(u, v) }; };
    const nearHouse = (u, v, m) => u > u0 - m && u < u1 + m && v > v0 - m && v < v1 + m;
    const nb = 2 + Math.floor(rnd() * 5);
    for (let t = 0, n = 0; t < nb * 5 && n < nb; t++) {
      const { u, v, xy } = inPlot(1.2); if (nearHouse(u, v, 1.5)) continue;
      if (!B.rectFree(xy[0], xy[0], xy[1], xy[1], 1.3)) continue; B.bush(xy[0], xy[1]); n++;
    }
    const nt = 1 + Math.floor(rnd() * 3);
    for (let t = 0, n = 0; t < nt * 6 && n < nt; t++) {
      const { u, v, xy } = inPlot(1.5); if (nearHouse(u, v, 2.2)) continue;
      if (!B.rectFree(xy[0], xy[0], xy[1], xy[1], 1.6)) continue; B.tree(xy[0], xy[1], rnd() < 0.3 ? R(1.05, 1.4) : R(0.75, 1.0), false, 'garden'); n++;
    }
    if (rnd() < 0.4) {
      for (let t = 0; t < 6; t++) {
        const { u, v, xy } = inPlot(2); if (nearHouse(u, v, 1)) continue;
        const w = R(1.2, 2.2), h = R(0.8, 1.4);
        if (!B.rectFree(xy[0] - w / 2, xy[0] + w / 2, xy[1] - h / 2, xy[1] + h / 2, 0.4)) continue;
        B.bed(xy[0] - w / 2, xy[0] + w / 2, xy[1] - h / 2, xy[1] + h / 2); break;
      }
    }
  });

  // built-up land: 24 m cells with a building or a road, widened by 48 m. Open land further out is "wild".
  const CC = 24, cw = Math.ceil((maxX - minX) / CC) + 1, ch = Math.ceil((maxZ - minZ) / CC) + 1, built = new Uint8Array(cw * ch);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) if (kind[j * nx + i] === BLD) built[Math.floor(j * CELL / CC) * cw + Math.floor(i * CELL / CC)] = 1;
  // only roads for cars count as built-up, not footpaths and trails
  for (const r of ctx.driveRoads || ctx.roads) for (let k = 1; k + 3 < r.length; k += 2) { const L = Math.hypot(r[k + 2] - r[k], r[k + 3] - r[k + 1]); for (let d = 0; d <= L; d += CC / 2) { const x = r[k] + (r[k + 2] - r[k]) * d / (L || 1), z = r[k + 1] + (r[k + 3] - r[k + 1]) * d / (L || 1), i = Math.floor((x - minX) / CC), j = Math.floor((z - minZ) / CC); if (i >= 0 && j >= 0 && i < cw && j < ch) built[j * cw + i] = 1; } }
  const nearBuilt = new Uint8Array(cw * ch);
  for (let j = 0; j < ch; j++) for (let i = 0; i < cw; i++) if (built[j * cw + i]) for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) { const a = i + di, b = j + dj; if (a >= 0 && b >= 0 && a < cw && b < ch) nearBuilt[b * cw + a] = 1; }
  const isWild = (x, z) => !nearBuilt[Math.floor((z - minZ) / CC) * cw + Math.floor((x - minX) / CC)];

  // open ground that no plot owns: tall grass with the odd tree and bush; in the wild of forest
  // climates (north, arctic, tropic) it becomes woodland instead, as it usually is in reality
  const fields = []; let fieldA = 0; const BS = 12;
  for (let z = minZ; z < maxZ - BS; z += BS) for (let x = minX; x < maxX - BS; x += BS) {
    let free = 0;
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) {
      const k = at(x + (a + 0.5) * BS / 3, z + (b + 0.5) * BS / 3); if (k >= 0 && kind[k] === FREE && owner[k] < 0) free++;
    }
    if (free < 8) continue;
    if (ctx.woodland && isWild(x + BS / 2, z + BS / 2) && (B.treeBudget ?? 1e9) > 0) {
      const n = ctx.woodland === 'jungle' ? 6 : 4;
      for (let t = 0; t < n * 2; t++) { const px = x + R(1, BS - 1), pz = z + R(1, BS - 1); if (!B.rectFree(px, px, pz, pz, 1.1)) continue; const c0 = B.trees.length; B.tree(px, pz, R(0.7, 1.4), false, 'forest'); if (B.trees.length > c0 && B.treeBudget != null) B.treeBudget--; }
      if (rnd() < 0.3) { const px = x + R(2, BS - 2), pz = z + R(2, BS - 2); if (B.rectFree(px, px, pz, pz, 1.2)) B.bush(px, pz); }
      continue;
    }
    fields.push({ x0: x, x1: x + BS, z0: z, z1: z + BS }); fieldA += BS * BS;
    const r = rnd();
    if (r < 0.1) { const px = x + R(2, BS - 2), pz = z + R(2, BS - 2); if (B.rectFree(px, px, pz, pz, 2)) B.tree(px, pz, R(0.8, 1.5), false, 'open'); }
    else if (r < 0.18) { const px = x + R(2, BS - 2), pz = z + R(2, BS - 2); if (B.rectFree(px, px, pz, pz, 1.4)) B.bush(px, pz); }
  }
  return { plots, plotA, fields, fieldA, houses: houses.length };
}
