// Street names painted discreetly on the road, like on a map, and house number plaques by
// the doors. All text goes into one canvas atlas, so a whole neighbourhood of labels costs two
// draw calls.
import * as THREE from 'three';

const ROAD_H = 1.5;                                 // street name text height across the road, m
const PLATE_W = 0.34, PLATE_H = 0.24;              // house number plaque next to the door

function atlas(items) {
  // items: [{text, kind:'sign'|'plate'}] -> canvas + uv rect per item
  const cells = items.map((it) => (it.kind === 'sign' ? { w: 512, h: 96 } : { w: 128, h: 96 }));
  const W = 2048; let x = 0, y = 0, rowH = 0;
  for (const c of cells) { if (x + c.w > W) { x = 0; y += rowH; rowH = 0; } c.x = x; c.y = y; x += c.w; rowH = Math.max(rowH, c.h); }
  const H = Math.max(96, 2 ** Math.ceil(Math.log2(y + rowH)));
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  items.forEach((it, i) => {
    const c = cells[i];
    if (it.kind === 'sign') {
      let fs = 66; g.font = `700 ${fs}px "Bricolage Grotesque", system-ui, sans-serif`;
      while (g.measureText(it.text.toUpperCase()).width > c.w - 20 && fs > 26) { fs -= 2; g.font = `700 ${fs}px "Bricolage Grotesque", system-ui, sans-serif`; }
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#ffffff';
      g.fillText(it.text.toUpperCase(), c.x + c.w / 2, c.y + c.h / 2 + 3);
      c.tw = Math.min(1, (g.measureText(it.text.toUpperCase()).width + 16) / c.w);   // share of the cell the text uses
    } else {
      g.fillStyle = '#f4f1ea'; g.fillRect(c.x, c.y, c.w, c.h);
      g.strokeStyle = '#2b2b2b'; g.lineWidth = 5; g.strokeRect(c.x + 6, c.y + 6, c.w - 12, c.h - 12);
      g.fillStyle = '#1b1b1b'; g.font = '800 60px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(it.text, c.x + c.w / 2, c.y + c.h / 2 + 3);
    }
    c.u0 = c.x / W; c.u1 = (c.x + c.w) / W; c.v0 = 1 - (c.y + c.h) / H; c.v1 = 1 - c.y / H;
  });
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  return { tex, cells };
}

/**
 * streets: [{name, w (road width), pts:[x0,z0,x1,z1,...]}]
 * plates:  [{text, x, y, z, nx, nz}] house numbers (wall point and outward normal)
 * opts:    {hAt(x,z), free(x,z) -> bool}
 */
export function buildLabels(streets, plates, opts) {
  const signs = [];
  for (const s of streets) {
    const p = s.pts; let total = 0; const seg = [];
    for (let i = 0; i + 3 < p.length; i += 2) { const L = Math.hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]); seg.push(L); total += L; }
    if (total < 25) continue;
    // a sign near each end and every 140 m between, on alternating sides of the street
    const at = [Math.min(25, total / 2)]; for (let d = at[0] + 90; d < total - 20; d += 90) at.push(d);
    at.forEach((d, n) => {
      let acc = 0;
      for (let i = 0; i < seg.length; i++) {
        if (acc + seg[i] < d) { acc += seg[i]; continue; }
        const t = (d - acc) / seg[i], ax = p[i * 2], az = p[i * 2 + 1], bx = p[i * 2 + 2], bz = p[i * 2 + 3];
        if (seg[i] < 10) break;                         // too short and curvy here for a straight text
        let ux = (bx - ax) / seg[i], uz = (bz - az) / seg[i];
        if (ux < -0.2 || (Math.abs(ux) <= 0.2 && uz < 0)) { ux = -ux; uz = -uz; }   // read left to right
        const tt = Math.max(5 / seg[i], Math.min(1 - 5 / seg[i], t));
        signs.push({ text: s.name, x: ax + (bx - ax) * tt, z: az + (bz - az) * tt, ux, uz, w: Math.min(s.w * 0.9, 9) });
        break;
      }
    });
  }
  if (!signs.length && !plates.length) return null;
  const names = [...new Set(signs.map((s) => s.text))], nums = [...new Set(plates.map((p) => p.text))];
  const items = [...names.map((t) => ({ text: t, kind: 'sign' })), ...nums.map((t) => ({ text: t, kind: 'plate' }))];
  const { tex, cells } = atlas(items);
  const cellOf = new Map(items.map((it, i) => [it.kind + ':' + it.text, cells[i]]));

  const pos = [], uv = [], nor = [];
  const quad = (cx, cy, cz, ux, uz, w, h, c, flip, nx, nz) => {
    const hx = (ux * w) / 2, hz = (uz * w) / 2, u0 = flip ? c.u1 : c.u0, u1 = flip ? c.u0 : c.u1;
    const v = [[cx - hx, cy - h / 2, cz - hz, u0, c.v0], [cx + hx, cy - h / 2, cz + hz, u1, c.v0], [cx + hx, cy + h / 2, cz + hz, u1, c.v1], [cx - hx, cy + h / 2, cz - hz, u0, c.v1]];
    for (const k of [0, 1, 2, 0, 2, 3]) { pos.push(v[k][0], v[k][1], v[k][2]); uv.push(v[k][3], v[k][4]); nor.push(nx, 0, nz); }
  };
  // street names: flat quads on the road, text running along the street (top edge on the left)
  const rpos = [], ruv = [];
  for (const s of signs) {
    const c = cellOf.get('sign:' + s.text);
    const L = ROAD_H * (512 / 96) * c.tw, hl = L / 2, hh = ROAD_H / 2, nx = -s.uz, nz = s.ux;
    const du = (c.u1 - c.u0) * (1 - c.tw) / 2, u0 = c.u0 + du, u1 = c.u1 - du;
    const lane = -s.w / 4;   // in a lane, clear of the centre line
    const P = (a, b) => { const x = s.x + s.ux * a + nx * (b + lane), z = s.z + s.uz * a + nz * (b + lane); return [x, opts.hAt(x, z) + opts.lift, z]; };
    const v = [[...P(-hl, hh), u0, c.v0], [...P(hl, hh), u1, c.v0], [...P(hl, -hh), u1, c.v1], [...P(-hl, -hh), u0, c.v1]];
    for (const k of [0, 1, 2, 0, 2, 3]) { rpos.push(v[k][0], v[k][1], v[k][2]); ruv.push(v[k][3], v[k][4]); }
  }
  for (const p of plates) {
    const c = cellOf.get('plate:' + p.text);
    quad(p.x + p.nx * 0.05, p.y, p.z + p.nz * 0.05, p.nz, -p.nx, PLATE_W, PLATE_H, c, false, p.nx, p.nz);
  }
  const group = new THREE.Group();
  if (rpos.length) {
    const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.Float32BufferAttribute(rpos, 3)); rg.setAttribute('uv', new THREE.Float32BufferAttribute(ruv, 2));
    rg.setAttribute('normal', new THREE.Float32BufferAttribute(rpos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3)); rg._own = true;
    const rm = new THREE.Mesh(rg, new THREE.MeshLambertMaterial({ map: tex, transparent: true, opacity: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 }));
    rm.receiveShadow = true; rm.renderOrder = 1; group.add(rm);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g._own = true;
  const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map: tex, side: THREE.DoubleSide }));
  m.castShadow = true; m.receiveShadow = true; if (pos.length) group.add(m);
  group.userData.dispose = () => tex.dispose();
  return group;
}

/** Numbers houses along their nearest street: odd numbers on one side, even on the other. */
export function numberHouses(houses, streets) {
  const byStreet = new Map();
  for (const h of houses) {
    if (h.num || !h.p) continue;
    let gx = 0, gz = 0; const m = h.p.length / 2; for (let i = 0; i < m; i++) { gx += h.p[i * 2]; gz += h.p[i * 2 + 1]; } gx /= m; gz /= m;
    let best = null;
    for (const s of streets) {
      const p = s.pts; let acc = 0;
      for (let i = 0; i + 3 < p.length; i += 2) {
        const ax = p[i], az = p[i + 1], ex = p[i + 2] - ax, ez = p[i + 3] - az, L = Math.hypot(ex, ez) || 1;
        let t = ((gx - ax) * ex + (gz - az) * ez) / (L * L); t = Math.max(0, Math.min(1, t));
        const qx = ax + ex * t, qz = az + ez * t, d = Math.hypot(gx - qx, gz - qz);
        if (!best || d < best.d) best = { d, s, along: acc + t * L, side: Math.sign(ex * (gz - az) - ez * (gx - ax)) || 1 };
        acc += L;
      }
    }
    if (!best || best.d > 45) continue;
    if (!byStreet.has(best.s)) byStreet.set(best.s, []);
    byStreet.get(best.s).push({ h, along: best.along, side: best.side });
  }
  for (const list of byStreet.values()) {
    for (const side of [1, -1]) {
      const l = list.filter((e) => e.side === side).sort((a, b) => a.along - b.along);
      l.forEach((e, i) => { e.h.num = String((side > 0 ? 1 : 2) + i * 2); });
    }
  }
}
