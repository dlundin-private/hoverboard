// Track editor over the world map, in two modes:
//  'map'  tap the map to place the start and then rings; drag rings to move them; pan and zoom.
//  'gps'  walk the real place with the phone: "Start here" and "Ring here" use your GPS position.
// The result is handed back as {start:{x,z,h}, rings:[{x,z}], splits:[ring index]} in local metres.

const MIN_GAP = 10;                  // metres between rings
const GPS_MAX_ACC = 25;              // do not place points with a worse GPS fix than this (m)

/**
 * opts: {map: {layer, ox, oz, S}, bounds: {minX,maxX,minZ,maxZ}, mode: 'map'|'gps',
 *        toXZ(lat, lon) -> {x, z} (gps mode), onDone(track), onCancel(), toast(text)}
 */
export function openEditor(opts) {
  const { map, bounds, mode } = opts;
  const root = document.createElement('div'); root.id = 'editor';
  root.innerHTML = `
    <canvas></canvas>
    <div class="edTop"><b>${mode === 'gps' ? 'Gå och sätt ut' : 'Rita banan'}</b><span class="edInfo"></span></div>
    <div class="edBar">
      ${mode === 'gps' ? '<button class="btn primary" data-a="start">Start här</button><button class="btn primary" data-a="ring">Ring här</button>' : ''}
      <button class="btn" data-a="undo">Ångra</button>
      <button class="btn" data-a="split" disabled>Segmentgräns</button>
      <button class="btn" data-a="del" disabled>Ta bort</button>
      <button class="btn" data-a="cancel">Avbryt</button>
      <button class="btn primary" data-a="done">Klar</button>
    </div>`;
  document.body.append(root);
  const cv = root.querySelector('canvas'), g = cv.getContext('2d'), info = root.querySelector('.edInfo');
  const btn = (a) => root.querySelector(`[data-a="${a}"]`);

  // view: centre (cx, cz) in metres, k pixels per metre
  let cx = (bounds.minX + bounds.maxX) / 2, cz = (bounds.minZ + bounds.maxZ) / 2, k = 1;
  let start = null; const rings = [], splits = new Set(); let sel = -1;
  let gpsPos = null, gpsAcc = null, watch = null, follow = mode === 'gps';
  const hist = [];

  const size = () => {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = Math.round(innerWidth * dpr); cv.height = Math.round(innerHeight * dpr);
    cv.style.width = innerWidth + 'px'; cv.style.height = innerHeight + 'px';
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  const fit = () => { k = Math.min(innerWidth / (bounds.maxX - bounds.minX + 40), innerHeight / (bounds.maxZ - bounds.minZ + 40)); };
  size(); fit();
  const toScreen = (x, z) => [innerWidth / 2 + (x - cx) * k, innerHeight / 2 + (z - cz) * k];
  const toWorld = (sx, sy) => ({ x: cx + (sx - innerWidth / 2) / k, z: cz + (sy - innerHeight / 2) / k });
  const inside = (p) => p.x > bounds.minX && p.x < bounds.maxX && p.z > bounds.minZ && p.z < bounds.maxZ;

  function draw() {
    g.clearRect(0, 0, innerWidth, innerHeight);
    g.fillStyle = '#6fa64a'; g.fillRect(0, 0, innerWidth, innerHeight);
    g.save();
    g.setTransform(1, 0, 0, 1, 0, 0);
    const dpr = cv.width / innerWidth;
    g.setTransform(dpr * k / map.S, 0, 0, dpr * k / map.S, dpr * (innerWidth / 2 - (cx - map.ox) * k), dpr * (innerHeight / 2 - (cz - map.oz) * k));
    g.drawImage(map.layer, 0, 0);
    g.restore();
    // route line
    const pts = start ? [start, ...rings] : rings;
    if (pts.length > 1) {
      g.lineWidth = 3; g.strokeStyle = 'rgba(255,106,26,.85)'; g.setLineDash([8, 6]); g.beginPath();
      pts.forEach((p, i) => { const [x, y] = toScreen(p.x, p.z); if (i) g.lineTo(x, y); else g.moveTo(x, y); }); g.stroke(); g.setLineDash([]);
    }
    if (start) {
      const [x, y] = toScreen(start.x, start.z), nx = rings[0];
      const a = nx ? Math.atan2(nx.z - start.z, nx.x - start.x) : -Math.PI / 2;
      g.save(); g.translate(x, y); g.rotate(a); g.fillStyle = '#21c46b'; g.strokeStyle = '#fff'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(14, 0); g.lineTo(-9, 9); g.lineTo(-9, -9); g.closePath(); g.fill(); g.stroke(); g.restore();
    }
    rings.forEach((p, i) => {
      const [x, y] = toScreen(p.x, p.z), last = i === rings.length - 1;
      g.beginPath(); g.arc(x, y, i === sel ? 15 : 12, 0, Math.PI * 2);
      g.fillStyle = last ? '#ffd400' : splits.has(i) ? '#ffb27a' : '#ff6a1a'; g.fill();
      g.lineWidth = i === sel ? 4 : 2; g.strokeStyle = '#fff'; g.stroke();
      g.fillStyle = '#14232b'; g.font = 'bold 12px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(i + 1), x, y + 0.5);
      if (splits.has(i)) { g.strokeStyle = '#fff'; g.lineWidth = 2; g.beginPath(); g.moveTo(x + 16, y - 10); g.lineTo(x + 16, y + 10); g.stroke(); }
    });
    if (gpsPos) {
      const [x, y] = toScreen(gpsPos.x, gpsPos.z);
      g.beginPath(); g.arc(x, y, Math.max(6, (gpsAcc || 10) * k), 0, Math.PI * 2); g.fillStyle = 'rgba(40,120,255,.18)'; g.fill();
      g.beginPath(); g.arc(x, y, 7, 0, Math.PI * 2); g.fillStyle = '#2878ff'; g.fill(); g.lineWidth = 2.5; g.strokeStyle = '#fff'; g.stroke();
    }
    const len = pts.reduce((s, p, i) => i ? s + Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z) : 0, 0);
    let t = (start ? '' : (mode === 'gps' ? 'Gå till starten och tryck Start här. ' : 'Tryck på kartan där banan ska starta. '))
      + (start ? rings.length + (rings.length === 1 ? ' ring' : ' ringar') + ', ' + (len / 1000).toFixed(2).replace('.', ',') + ' km. ' : '')
      + (start && mode === 'map' ? 'Tryck för nästa ring, dra för att flytta. ' : '');
    if (mode === 'gps') t += gpsAcc == null ? 'Väntar på GPS…' : gpsPos && !inside(gpsPos) ? 'Du är utanför kartan.' : 'GPS ±' + Math.round(gpsAcc) + ' m.';
    info.textContent = ' ' + t;
    btn('split').disabled = sel < 0 || sel >= rings.length - 1; btn('del').disabled = sel < 0;
    btn('done').disabled = !start || rings.length < 2;
  }

  const snapshot = () => { hist.push(JSON.stringify({ start, rings, splits: [...splits] })); if (hist.length > 60) hist.shift(); };
  const tooClose = (p, skip = -1) => [start, ...rings].some((q, i) => q && i - 1 !== skip && Math.hypot(q.x - p.x, q.z - p.z) < MIN_GAP);
  function addPoint(p) {
    if (!inside(p)) { opts.toast('Utanför kartan'); return; }
    if (rings.length >= 60) { opts.toast('Max 60 ringar'); return; }
    if (start && tooClose(p)) { opts.toast('För nära en annan ring'); return; }
    snapshot();
    if (!start) start = { x: p.x, z: p.z }; else rings.push({ x: p.x, z: p.z });
    sel = -1; draw();
  }
  const hit = (sx, sy) => {
    for (let i = rings.length - 1; i >= 0; i--) { const [x, y] = toScreen(rings[i].x, rings[i].z); if (Math.hypot(x - sx, y - sy) < 18) return i; }
    if (start) { const [x, y] = toScreen(start.x, start.z); if (Math.hypot(x - sx, y - sy) < 18) return -2; }
    return -1;
  };

  // pointer: tap = place / select, drag on a ring = move it, drag elsewhere = pan, two fingers = zoom
  const ptrs = new Map(); let downAt = null, dragging = null, moved = false, pinch = null;
  cv.addEventListener('pointerdown', (e) => {
    cv.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), k }; downAt = null; return; }
    downAt = { x: e.clientX, y: e.clientY, cx, cz }; moved = false;
    const h = mode === 'map' ? hit(e.clientX, e.clientY) : -1; dragging = h === -1 ? null : h;
    if (dragging !== null) snapshot();
  });
  cv.addEventListener('pointermove', (e) => {
    if (!ptrs.has(e.pointerId)) return; ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && ptrs.size === 2) { const [a, b] = [...ptrs.values()]; k = Math.min(12, Math.max(0.3, pinch.k * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d)); draw(); return; }
    if (!downAt) return;
    const dx = e.clientX - downAt.x, dy = e.clientY - downAt.y; if (Math.hypot(dx, dy) > 6) moved = true;
    if (!moved) return;
    if (dragging !== null) { const p = toWorld(e.clientX, e.clientY); if (dragging === -2) start = p; else rings[dragging] = p; }
    else { cx = downAt.cx - dx / k; cz = downAt.cz - dy / k; follow = false; }
    draw();
  });
  const up = (e) => {
    ptrs.delete(e.pointerId); if (ptrs.size < 2) pinch = null;
    if (!downAt) return;
    if (!moved) {
      const h = hit(e.clientX, e.clientY);
      if (h >= 0) sel = sel === h ? -1 : h; else if (mode === 'map') addPoint(toWorld(e.clientX, e.clientY)); else sel = -1;
      if (dragging !== null && hist.length) hist.pop();
      draw();
    }
    downAt = null; dragging = null;
  };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('wheel', (e) => { e.preventDefault(); const before = toWorld(e.clientX, e.clientY); k = Math.min(12, Math.max(0.3, k * Math.exp(-e.deltaY * 0.0015))); const after = toWorld(e.clientX, e.clientY); cx += before.x - after.x; cz += before.z - after.z; draw(); }, { passive: false });
  const onResize = () => { size(); draw(); }; window.addEventListener('resize', onResize);

  root.querySelector('.edBar').addEventListener('click', (e) => {
    const a = e.target.closest('button')?.dataset.a; if (!a) return;
    if (a === 'undo') { const h = hist.pop(); if (h) { const o = JSON.parse(h); start = o.start; rings.length = 0; rings.push(...o.rings); splits.clear(); o.splits.forEach((v) => splits.add(v)); sel = -1; } draw(); }
    if (a === 'split' && sel >= 0) { snapshot(); if (splits.has(sel)) splits.delete(sel); else splits.add(sel); draw(); }
    if (a === 'del' && sel >= 0) {
      snapshot(); rings.splice(sel, 1);
      const ns = [...splits].filter((v) => v !== sel).map((v) => (v > sel ? v - 1 : v)); splits.clear(); ns.forEach((v) => splits.add(v)); sel = -1; draw();
    }
    if (a === 'start' || a === 'ring') {
      if (!gpsPos) { opts.toast('Väntar på GPS'); return; }
      if (gpsAcc > GPS_MAX_ACC) { opts.toast('GPS:en är för osäker just nu (±' + Math.round(gpsAcc) + ' m)'); return; }
      if (a === 'start') { if (!inside(gpsPos)) { opts.toast('Utanför kartan'); return; } snapshot(); start = { ...gpsPos }; draw(); }
      else if (!start) opts.toast('Sätt starten först'); else addPoint(gpsPos);
    }
    if (a === 'cancel') { close(); opts.onCancel(); }
    if (a === 'done') {
      if (!start || rings.length < 2) return;
      const h = Math.atan2(rings[0].x - start.x, rings[0].z - start.z);
      const r2 = (v) => Math.round(v * 100) / 100;
      close();
      opts.onDone({ start: { x: r2(start.x), z: r2(start.z), h: +h.toFixed(3) }, rings: rings.map((p) => ({ x: r2(p.x), z: r2(p.z) })), splits: [...splits].filter((v) => v < rings.length - 1).sort((a, b) => a - b) });
    }
  });

  if (mode === 'gps') {
    if (!navigator.geolocation) { opts.toast('Den här enheten har ingen GPS i webbläsaren'); }
    else watch = navigator.geolocation.watchPosition((pos) => {
      gpsPos = opts.toXZ(pos.coords.latitude, pos.coords.longitude); gpsAcc = pos.coords.accuracy;
      if (follow) { cx = gpsPos.x; cz = gpsPos.z; k = Math.max(k, 2.5); }
      draw();
    }, (err) => { opts.toast(err.code === 1 ? 'Spelet fick inte använda platsen. Tillåt plats i webbläsaren.' : 'Ingen GPS-position'); }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
  }
  function close() { if (watch != null) navigator.geolocation.clearWatch(watch); window.removeEventListener('resize', onResize); root.remove(); }
  draw();
  return { close };
}
