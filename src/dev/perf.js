// Performance measurement: per-frame timings and renderer counts, an on-screen overlay (?perf=1,
// also on phones) and recording for the benchmark (tests/perf.spec.ts).
//
// Times are CPU times on the main thread: the whole frame function, the physics step and the
// render call (which includes WebGL command submission, not the GPU's own work).

const S = {
  rec: null,           // recording: array of frame samples, or null
  last: null,          // last frame's sample
  marks: {},
  overlay: null,
  hist: [],            // recent samples for the overlay
};

const now = () => performance.now();

// GPU time per frame with stats-gl (MIT), via WebGL timer queries. Loaded only when measuring.
// Not every browser has timer queries (Safari/iOS needs a feature flag, CI renders in software):
// then the GPU time is null.
let prof = null;
export async function enableGpu(renderer) {
  if (prof) return prof.ext ? true : false;
  try {
    const { StatsProfiler } = await import('stats-gl');
    prof = new StatsProfiler({ trackGPU: true, trackFPS: false, samplesLog: 1 });
    await prof.init(renderer);   // wraps renderer.render with GPU timer queries
    return !!prof.ext;
  } catch { prof = null; return false; }
}

export function frameStart(renderer) {
  S.t0 = now(); S.marks = { physics: 0, render: 0 };
  renderer.info.autoReset = false; renderer.info.reset();
}
/** time a part of the frame: const end = mark('physics'); ...; end(); */
export function mark(name) { const t = now(); return () => { S.marks[name] = (S.marks[name] || 0) + now() - t; }; }

export function frameEnd(renderer, dt) {
  const r = renderer.info.render;
  let gpu = null;
  if (prof && prof.ext) { prof.update(); const g = prof.getData().gpu; gpu = g > 0 ? g : null; }   // results arrive a frame or two late
  const s = { frame: now() - S.t0, physics: S.marks.physics, render: S.marks.render, gpu, calls: r.calls, tris: r.triangles, dt: dt * 1000 };
  S.last = s;
  if (S.rec) S.rec.push(s);
  if (S.overlay) { S.hist.push(s); if (S.hist.length > 60) S.hist.shift(); }
}

export function startRecording() { S.rec = []; }
export function stopRecording() { const r = S.rec || []; S.rec = null; return r; }

const pct = (arr, p) => { if (!arr.length) return 0; const a = [...arr].sort((x, y) => x - y); return a[Math.min(a.length - 1, Math.floor(p * a.length))]; };
const avg = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0);
const r1 = (v) => Math.round(v * 10) / 10;

const gpuOf = (rec, fn) => { const g = rec.map((s) => s.gpu).filter((v) => v != null); return g.length ? r1(fn(g)) : null; };
/** Summary of recorded frames: averages, 95th percentiles and maxima. */
export function summarize(rec) {
  const col = (k) => rec.map((s) => s[k]);
  return {
    frames: rec.length,
    fps: r1(1000 / Math.max(1, avg(col('dt')))),
    frameMsAvg: r1(avg(col('frame'))), frameMsP95: r1(pct(col('frame'), 0.95)),
    physicsMsAvg: r1(avg(col('physics'))), physicsMsP95: r1(pct(col('physics'), 0.95)),
    renderMsAvg: r1(avg(col('render'))), renderMsP95: r1(pct(col('render'), 0.95)),
    callsAvg: Math.round(avg(col('calls'))), callsMax: Math.max(0, ...col('calls')),
    trisAvg: Math.round(avg(col('tris'))), trisMax: Math.max(0, ...col('tris')),
    gpuMsAvg: gpuOf(rec, avg), gpuMsP95: gpuOf(rec, (a) => pct(a, 0.95)),
  };
}

/** On-screen overlay, turned on with ?perf=1 in the address. */
export function showOverlay(extra) {
  if (!S.overlay) {
    const el = document.createElement('pre');
    el.style.cssText = 'position:fixed;left:6px;bottom:6px;z-index:99;margin:0;padding:6px 8px;background:rgba(0,0,0,.62);color:#cfe;font:11px/1.35 ui-monospace,monospace;border-radius:6px;pointer-events:none;white-space:pre';
    document.body.appendChild(el); S.overlay = el; S.extra = extra;
    setInterval(() => {
      if (!S.hist.length) return;
      const s = summarize(S.hist), x = S.extra ? S.extra() : {};
      S.overlay.textContent =
        `${s.fps} fps   bild ${s.frameMsAvg} ms (p95 ${s.frameMsP95})\n` +
        `GPU ${s.gpuMsAvg != null ? s.gpuMsAvg + ' ms (p95 ' + s.gpuMsP95 + ')' : 'mäts inte i den här webbläsaren'}\n` +
        `fysik ${s.physicsMsAvg} ms   rendering ${s.renderMsAvg} ms\n` +
        `ritanrop ${s.callsAvg}   trianglar ${Math.round(s.trisAvg / 1000)}k\n` +
        Object.entries(x).map(([k, v]) => `${k} ${v}`).join('   ');
    }, 500);
  }
}
