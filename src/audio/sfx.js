// Recorded sounds (CC0, Kenney and Freesound; see public/sfx/CREDITS.txt) played with Howler.js (MIT).
//
// Loops follow the ride, Tron style: a clean buzzing synth core (rendered with ffmpeg, whole
// cycles so it loops seamlessly) that glides up in pitch with speed, a deep electric rumble under it
// and a thin digital shimmer on top; pitch and volume rise with
// speed, wind grows with the square of the speed, the laser hums while it is the chosen edge.
// One-shots (cuts, snaps, thumps, chimes) get a little random pitch so repeats do not sound alike.
// Files are AAC (.m4a), which every browser plays, iOS Safari included; Howler unlocks audio on the
// first touch on iOS.
import { Howl, Howler } from 'howler';

const BASE = 'sfx/';
const ONE = {
  cut: ['cut1', 'cut2', 'cut3', 'cut4', 'cut5', 'cut6'], bush: ['bush1', 'bush2'], tree_fall: ['tree_fall'], snap: ['snap'],
  body_fall: ['body_fall'], jump: ['jump'], laser_cut: ['laser_cut'], wood_hit: ['wood_hit'], plank: ['plank'],
  soft_hit: ['soft_hit'], land: ['land'], crash: ['crash'], ring: ['ring'], ring_seg: ['ring_seg'],
  finish: ['finish'], tick: ['tick'], go: ['go'], ui: ['ui'],
};
const LOOPS = ['hover_tron', 'hover_low', 'hover_high', 'wind', 'laser_hum'];
let howls = null, loops = null;
const last = {};

/** Creates the sounds (call on the first user gesture) and starts the loops silently. */
export function sfxInit() {
  if (howls) return;
  soften();
  howls = {};
  for (const [k, files] of Object.entries(ONE)) howls[k] = files.map((f) => new Howl({ src: [BASE + f + '.m4a'], preload: true }));
  loops = {};
  for (const k of LOOPS) { const h = new Howl({ src: [BASE + k + '.m4a'], loop: true, volume: 0, preload: true }); loops[k] = { h, id: h.play(), vol: 0 }; }
}

// Easy on the ears: everything goes through a gentle high shelf (-6 dB above about 5 kHz), a low-pass
// at 11 kHz and a soft compressor that takes the peaks, before the speakers.
let softened = false;
function soften() {
  const ctx = Howler.ctx, out = Howler.masterGain;
  if (softened || !ctx || !out) return;
  softened = true;
  const shelf = ctx.createBiquadFilter(); shelf.type = 'highshelf'; shelf.frequency.value = 5000; shelf.gain.value = -6;
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 11000; lp.Q.value = 0.5;
  const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -20; comp.knee.value = 12; comp.ratio.value = 3; comp.attack.value = 0.01; comp.release.value = 0.25;
  out.disconnect(); out.connect(shelf).connect(lp).connect(comp).connect(ctx.destination);
}

/** Plays a one-shot: vol 0..1, rate = playback speed (pitch); min ms between repeats of the same sound. */
export function sfx(name, vol = 1, rate = 1, minGap = 0) {
  if (!howls || !howls[name]) return;
  const now = performance.now();
  if (minGap && now - (last[name] || 0) < minGap) return;
  last[name] = now;
  const list = howls[name], h = list[Math.floor(Math.random() * list.length)];
  const id = h.play();
  h.volume(Math.max(0, Math.min(1, vol)), id);
  h.rate(rate * (0.94 + Math.random() * 0.12), id);
}

const ease = (l, v, k) => { l.vol += (v - l.vol) * k; l.h.volume(l.vol, l.id); };
/** Every frame: on = riding (or in the garage), sp in m/s, mow 0..1 how much is being cut. */
export function sfxLoops(on, sp, boosting, grounded, mow, laserOn, laserActive, dt) {
  if (!loops) return;
  const k = Math.min(1, dt * 6), v = Math.min(1, sp / 30);
  ease(loops.hover_tron, on ? 0.16 + v * 0.32 + (boosting ? 0.1 : 0) : 0, k);
  loops.hover_tron.h.rate(0.62 + v * 1.0 + (boosting ? 0.18 : 0), loops.hover_tron.id);   // the light-cycle glide
  ease(loops.hover_low, on ? 0.32 + v * 0.18 + (boosting ? 0.08 : 0) : 0, k);
  loops.hover_low.h.rate(0.85 + v * 0.3, loops.hover_low.id);
  ease(loops.hover_high, on ? 0.02 + v * v * 0.16 + (boosting ? 0.08 : 0) : 0, k);
  loops.hover_high.h.rate(0.9 + v * 0.5 + (boosting ? 0.1 : 0), loops.hover_high.id);
  ease(loops.wind, on ? Math.min(0.75, v * v * 0.8) * (grounded ? 1 : 1.2) : 0, k);
  loops.wind.h.rate(0.85 + v * 0.35, loops.wind.id);
  ease(loops.laser_hum, laserOn ? 0.08 + (laserActive ? 0.18 : 0) + mow * 0.1 : 0, k);
  loops.laser_hum.h.rate(1.6 + v * 0.6, loops.laser_hum.id);
}

export function sfxMute(m) { Howler.mute(!!m); }
export function sfxPause(p) { const c = Howler.ctx; if (!c) return; if (p) c.suspend(); else c.resume(); }

/** For debugging: state of the loops and how many sounds have loaded. */
export function sfxState() {
  if (!howls) return { ready: false };
  const all = [...Object.values(howls).flat(), ...Object.values(loops).map((l) => l.h)];
  return {
    ready: true, ctx: Howler.ctx && Howler.ctx.state, loaded: all.filter((h) => h.state() === 'loaded').length, total: all.length,
    loops: Object.fromEntries(Object.entries(loops).map(([k, l]) => [k, { vol: +l.vol.toFixed(2), rate: +l.h.rate(l.id).toFixed(2), playing: l.h.playing(l.id) }])),
  };
}
