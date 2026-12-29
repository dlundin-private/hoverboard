// Minimap in the corner: round, rotated so the direction of travel is up.
// The base layer (streets, houses, water, hedges) is drawn once per world.

const S = 0.8; // pixels per meter in the base layer
const AREA = { grass: '#8fb352', park: '#8fb352', scrub: '#7fa64a', wood: '#4f7d36', water: '#5a9ccc', pitch: '#7cbf57', paved: '#c4beb3', flower: '#b46b8a' };
let layer = null, ox = 0, oz = 0, el = null, g = null, big = false;

export function initMinimap(store) {
  el = document.createElement('canvas');
  el.id = 'minimap'; el.className = 'hidden';
  el.setAttribute('aria-label', 'Minikarta');
  document.body.append(el);
  g = el.getContext('2d');
  big = store.get('hk-mapbig') === '1';
  const flip = () => { big = !big; store.set('hk-mapbig', big ? '1' : '0'); size(); };
  el.addEventListener('pointerdown', (e) => { e.stopPropagation(); flip(); });
  window.addEventListener('keydown', (e) => { if (e.code === 'KeyM' && !e.repeat && !(e.target instanceof HTMLInputElement)) flip(); });
  size();
  window.addEventListener('resize', size);
}
function size() {
  const narrow = window.innerWidth < 600;   // phones: smaller, it sits beside the cutting-speed bar
  const css = big ? (narrow ? 190 : 220) : (narrow ? 106 : 132), dpr = Math.min(2, window.devicePixelRatio || 1);
  el.style.width = el.style.height = css + 'px';
  el.width = el.height = Math.round(css * dpr);
}

/** Draws the base layer for a new world. */
export function setMapWorld(W) {
  const pad = 40;
  ox = W.minX - pad; oz = W.minZ - pad;
  const w = Math.ceil((W.maxX - W.minX + pad * 2) * S), h = Math.ceil((W.maxZ - W.minZ + pad * 2) * S);
  layer = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
  const c = layer.getContext('2d');
  const X = (x) => (x - ox) * S, Z = (z) => (z - oz) * S;
  c.fillStyle = '#6fa64a'; c.fillRect(0, 0, w, h);
  // sea (below sea level in the terrain)
  const T = W.terrain;
  if (T && isFinite(T.sea)) {
    c.fillStyle = AREA.water;
    for (let j = 0; j < T.nz; j++) for (let i = 0; i < T.nx; i++) if (T.heights[j * T.nx + i] < T.sea) c.fillRect(X(T.x0 + (i - 0.5) * T.s), Z(T.z0 + (j - 0.5) * T.s), T.s * S + 1, T.s * S + 1);
  }
  const poly = (p) => { c.beginPath(); c.moveTo(X(p[0]), Z(p[1])); for (let i = 2; i < p.length; i += 2) c.lineTo(X(p[i]), Z(p[i + 1])); c.closePath(); };
  for (const a of W.mapAreas || []) { if (!AREA[a.kind]) continue; c.fillStyle = AREA[a.kind]; poly(a.p); c.fill(); }
  // streets
  for (const r of W.mapRects || []) { c.fillStyle = r.c === 'r' ? '#5d626b' : '#c9c3b8'; c.fillRect(X(r.x - r.sx / 2), Z(r.z - r.sz / 2), r.sx * S, r.sz * S); }
  c.lineCap = 'round'; c.lineJoin = 'round';
  for (const pass of ['p', 'r']) for (const l of W.mapLines || []) {
    if (l.c !== pass) continue;
    c.strokeStyle = l.c === 'r' ? '#5d626b' : '#d8d1c4'; c.lineWidth = Math.max(1.2, l.w * S);
    c.beginPath(); c.moveTo(X(l.p[0]), Z(l.p[1])); for (let i = 2; i < l.p.length; i += 2) c.lineTo(X(l.p[i]), Z(l.p[i + 1])); c.stroke();
  }
  // street names along their longest straight piece
  c.font = '600 9px system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
  for (const st of W.mapStreets || []) {
    const p = st.pts; let bi = -1, bl = 0;
    for (let i = 0; i + 3 < p.length; i += 2) { const L = Math.hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]); if (L > bl) { bl = L; bi = i; } }
    if (bi < 0 || bl * S < c.measureText(st.name).width + 6) continue;
    let a = Math.atan2(p[bi + 3] - p[bi + 1], p[bi + 2] - p[bi]); if (a > Math.PI / 2) a -= Math.PI; if (a < -Math.PI / 2) a += Math.PI;
    c.save(); c.translate(X((p[bi] + p[bi + 2]) / 2), Z((p[bi + 1] + p[bi + 3]) / 2)); c.rotate(a);
    c.lineWidth = 2.5; c.strokeStyle = 'rgba(40,44,50,.9)'; c.strokeText(st.name, 0, 0); c.fillStyle = '#fff'; c.fillText(st.name, 0, 0); c.restore();
  }
  // hedges and fences
  const seg = (list, col, wd) => {
    c.strokeStyle = col; c.lineWidth = wd; c.beginPath();
    for (const q of list) { const dx = Math.cos(q.ry) * q.len / 2, dz = -Math.sin(q.ry) * q.len / 2; c.moveTo(X(q.cx - dx), Z(q.cz - dz)); c.lineTo(X(q.cx + dx), Z(q.cz + dz)); }
    c.stroke();
  };
  seg(W.hedges, '#2f5f27', 1.6); seg(W.fences, '#efe9dc', 1);
  // houses
  c.fillStyle = '#7b5a4f';
  for (const o of W.obs) {
    if (o.t === 'p') { poly(o.pts); c.fill(); }
    else if (o.t === 'r') { c.fillStyle = '#d9a45c'; poly(o.pts); c.fill(); c.fillStyle = '#7b5a4f'; }
    else if (o.t === 'b' && o.h > 2) c.fillRect(X(o.x0), Z(o.z0), (o.x1 - o.x0) * S, (o.z1 - o.z0) * S);
  }
}

/** Paints a spot on the map (sown plants). */
export function mapPaint(x, z, r, col) { if (!layer) return; const c = layer.getContext('2d'); c.fillStyle = col; c.beginPath(); c.arc((x - ox) * S, (z - oz) * S, r * S, 0, Math.PI * 2); c.fill(); }

/** The drawn map of the current world, for the track editor: layer canvas, origin and pixels per metre. */
export function mapLayer() { return layer ? { layer, ox, oz, S } : null; }

export function showMinimap(on) { if (el) el.classList.toggle('hidden', !on); }

/** Draws the map around the player. route: rings, next: index of the next ring (-1 = none). */
export function drawMinimap(P, route, next) {
  if (!el || !layer || el.classList.contains('hidden')) return;
  const W = el.width, R = W / 2, view = big ? 190 : 140; // meters from the center to the edge
  const k = R / view;
  g.save();
  g.clearRect(0, 0, W, W);
  g.beginPath(); g.arc(R, R, R - 1, 0, Math.PI * 2); g.clip();
  g.fillStyle = '#6fa64a'; g.fillRect(0, 0, W, W);
  g.translate(R, R); g.rotate(P.h - Math.PI); g.scale(k / S, k / S);
  g.translate(-(P.x - ox) * S, -(P.z - oz) * S);
  g.imageSmoothingEnabled = true;
  g.drawImage(layer, 0, 0);
  // rings
  if (route) for (let i = 0; i < route.length; i++) {
    if (next >= 0 && i < next) continue;
    const p = route[i], x = (p.x - ox) * S, z = (p.z - oz) * S;
    const cur = i === next, after = next >= 0 && i === next + 1, rad = (cur ? 7 : after ? 5.5 : 4.5) * S / k;
    g.beginPath(); g.arc(x, z, rad, 0, Math.PI * 2);
    g.fillStyle = cur ? '#ff6a1a' : p.finish ? '#ffd400' : after ? '#ffb27a' : 'rgba(255,255,255,.85)';
    g.fill(); g.lineWidth = 1.5 * S / k; g.strokeStyle = 'rgba(20,35,43,.7)'; g.stroke();
  }
  g.restore();
  // player: arrow in the middle, always pointing up
  g.save(); g.translate(R, R);
  const s = W / 132;
  g.beginPath(); g.moveTo(0, -9 * s); g.lineTo(6 * s, 7 * s); g.lineTo(0, 3.5 * s); g.lineTo(-6 * s, 7 * s); g.closePath();
  g.fillStyle = '#ff6a1a'; g.fill(); g.lineWidth = 1.6 * s; g.strokeStyle = '#fff'; g.stroke();
  g.restore();
  // frame
  g.beginPath(); g.arc(R, R, R - 1.5 * s, 0, Math.PI * 2); g.lineWidth = 2.5 * s; g.strokeStyle = 'rgba(255,255,255,.85)'; g.stroke();
}
