// Music that follows the ride, composed and synthesised here (no recordings): a slow four-chord
// progression in D minor at 100 bpm in four layers. A warm pad is always there while riding, a soft bass
// joins with speed, a plucked arpeggio with flow, and a light beat when the flow is high. In the
// air everything but the pad falls away and the tone darkens, and it all returns on landing.
// Runs through Howler's master, so the mute and the softening filters apply.
import { Howler } from 'howler';

const STEP = 0.3;                      // an eighth note, s
const CHORDS = [                       // bass, pad notes (MIDI); each lasts two bars
  [38, [57, 60, 64, 65]], [34, [57, 58, 62, 65]], [41, [55, 57, 60, 65]], [36, [55, 60, 62, 64]],
];
const ARP = [0, 2, 1, 3, 2, 4, 3, 1];
const hz = (m) => 440 * 2 ** ((m - 69) / 12);
let M = null, step = 0, nextT = 0, lastSet = 0;

function setup(ctx) {
  const out = ctx.createGain(); out.gain.value = 0;
  const tone = ctx.createBiquadFilter(); tone.type = 'lowpass'; tone.frequency.value = 2500; tone.Q.value = 0.4;
  tone.connect(out).connect(Howler.masterGain);
  const bus = {};
  for (const k of ['pad', 'bass', 'arp', 'beat']) { bus[k] = ctx.createGain(); bus[k].gain.value = 0; bus[k].connect(tone); }
  // a dotted-eighth echo on the arpeggio gives it space
  const echo = ctx.createDelay(1), fb = ctx.createGain(); echo.delayTime.value = STEP * 1.5; fb.gain.value = 0.35;
  bus.arp.connect(echo); echo.connect(fb).connect(echo); fb.connect(tone);
  const noise = ctx.createBuffer(1, ctx.sampleRate * 0.1, ctx.sampleRate), d = noise.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  M = { ctx, out, tone, bus, noise, lv: { pad: 0, bass: 0, arp: 0, beat: 0 } };
}

function note(bus, type, f, t, dur, vol, attack, detune = 0) {
  const { ctx } = M, o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.value = f; o.detune.value = detune;
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + attack); g.gain.setTargetAtTime(0, t + Math.max(attack, dur * 0.6), dur * 0.18);
  o.connect(g).connect(bus); o.start(t); o.stop(t + dur * 1.6);
}

function play(i, t) {
  const { ctx, bus, lv, noise } = M, [root, pad] = CHORDS[Math.floor(i / 16) % CHORDS.length], s = i % 16;
  if (s === 0) for (const n of pad) for (const d of [-6, 6]) note(bus.pad, 'triangle', hz(n), t, STEP * 16, 0.05, 1.1, d);
  if (lv.bass > 0.01 && (s % 8 === 0 || s % 8 === 3 || s % 8 === 6)) note(bus.bass, 'triangle', hz(root), t, STEP * 1.8, 0.24, 0.02);
  if (lv.arp > 0.01) { const k = ARP[(i + (Math.floor(i / 32) % 2) * 3) % 8]; note(bus.arp, 'triangle', hz(pad[k % 4] + 12 + (k > 3 ? 12 : 0)), t, STEP * 1.3, 0.1, 0.008); }
  if (lv.beat > 0.01) {
    if (s % 4 === 0) { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.setValueAtTime(105, t); o.frequency.exponentialRampToValueAtTime(44, t + 0.12); g.gain.setValueAtTime(0.42, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.28); o.connect(g).connect(bus.beat); o.start(t); o.stop(t + 0.3); }
    if (s % 4 === 2) { const n = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(); n.buffer = noise; f.type = 'bandpass'; f.frequency.value = 4200; g.gain.setValueAtTime(0.07, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.07); n.connect(f).connect(g).connect(bus.beat); n.start(t); }
  }
}

/** Every frame: on = riding with music on, sp in m/s, flow 0..1. */
export function musicFrame(on, sp, flow, grounded) {
  const ctx = Howler.ctx;
  if (!ctx || !Howler.masterGain || ctx.state !== 'running') return;
  if (!M) { if (!on) return; setup(ctx); }
  const now = ctx.currentTime;
  if (now - lastSet > 0.08) {
    lastSet = now;
    const r = (a, b, x) => Math.max(0, Math.min(1, (x - a) / (b - a))), air = grounded ? 1 : 0.12, tc = grounded ? 0.5 : 0.12;
    const want = { pad: 0.8, bass: r(4, 12, sp) * air, arp: r(0.15, 0.5, flow) * (grounded ? 1 : 0.4), beat: r(0.45, 0.75, flow) * air };
    for (const k in want) { M.lv[k] = want[k]; M.bus[k].gain.setTargetAtTime(want[k], now, tc); }
    M.tone.frequency.setTargetAtTime(grounded ? 1600 + flow * 4200 : 750, now, tc * 0.6);
    M.out.gain.setTargetAtTime(on ? 0.5 : 0, now, on ? 0.8 : 0.3);
  }
  if (!on) { nextT = 0; return; }
  if (nextT < now - 0.05) { nextT = now + 0.08; step = Math.ceil(step / 16) * 16; }   // first start, or back from a hidden tab: begin on a chord
  while (nextT < now + 0.2) { play(step++, nextT); nextT += STEP; }
}

export const musicState = () => M && { step, ...M.lv, tone: Math.round(M.tone.frequency.value), out: +M.out.gain.value.toFixed(2) };
