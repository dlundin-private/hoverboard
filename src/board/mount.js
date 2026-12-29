// Getting going, skimboard style: the rider stands with the board in the hand, runs, drops the board
// so it skims along the ground ahead, and jumps on. This module only keeps track of where in that
// sequence we are; the poses are in rider.js/riderModel.js and the board itself is placed by game.js.
//
//   hold: standing still, board in hand     run: running up to speed
//   drop: the board leaves the hand         leap: in the air, onto the board     ride: on the board
//
// D (0..1) is how far the board has come from the hand to the ground, R (0..1) the rider from the
// ground to the deck. The physics body is the board all along: while running it is pushed by the run.
export const RUN_V = 5;                    // running speed at the jump (m/s)
const RUN_UP = 0.85, DROP = 0.3, LEAP = 0.36, PICK = 0.42;

export function createMount(rideMin) {     // rideMin: below this speed (m/s) the board cannot pull, so you run
  const m = { state: 'hold', D: 0, R: 0, runT: 0, idle: 0, air: 0, phase: 0, legs: 0, fast: false, wait: false };
  m.set = (state) => { m.state = state; m.D = m.R = state === 'ride' ? 1 : 0; m.runT = m.idle = m.air = m.legs = 0; m.fast = m.wait = false; };
  /**
   * inp: {thr, press, jump}; b: {grounded, sp, fwd, stop} (speed, speed along the nose, and whether
   * braking to a standstill ends with stepping off instead of backing up).
   * Returns {dv (push this step, m/s), thr (what is left for the motor), still (hold the board in place), event}.
   */
  m.step = (dt, inp, b) => {
    const out = { dv: 0, thr: inp.thr, still: false, event: '' };
    m.air = b.grounded ? 0 : m.air + dt;
    if (inp.thr >= 0) m.wait = false;
    if (m.state === 'ride') {
      m.D = m.R = 1; if (b.fwd > 1.5) m.fast = true;
      m.idle = b.grounded && b.sp < 1.2 && !inp.thr && !inp.press && !inp.jump ? m.idle + dt : 0;
      if (inp.thr > 0 && b.grounded && b.fwd < rideMin && b.fwd > -1.5) { m.state = 'run'; m.runT = 0; }
      else if (m.idle > 0.35) m.state = 'hold';
      else if (b.stop && m.fast && inp.thr < 0 && b.grounded && b.fwd < 0.9 && b.sp < 1.5) { m.state = 'hold'; m.wait = true; m.fast = false; m.idle = 0; }
      else return out;
    }
    if (m.state === 'hold') {
      if (inp.thr > 0) { m.state = 'run'; m.runT = 0; }
      else if ((inp.thr < 0 && !m.wait) || inp.press || inp.jump || b.sp > 1.5 || m.air > 0.15) { m.state = 'drop'; out.event = 'drop'; }
      else out.still = true;
    }
    if (m.state === 'run') {
      m.runT += dt * Math.max(0.6, Math.min(1, inp.thr));   // a light touch only makes the run-up a little longer
      if (inp.thr <= 0) { m.state = b.fwd > 2 ? 'drop' : 'hold'; if (b.fwd > 2) out.event = 'drop'; }
      else if (m.air > 0.15 || (b.fwd > RUN_V * 0.86 && m.D === 0 && m.R === 0)) { m.state = 'drop'; out.event = 'drop'; }
    }
    const to = (v, goal, time) => (goal > v ? Math.min(goal, v + dt / time) : Math.max(goal, v - dt / time));
    if (m.state === 'hold' || m.state === 'run') { m.D = to(m.D, 0, m.state === 'run' ? PICK * 0.6 : PICK); m.R = to(m.R, 0, m.state === 'run' ? PICK * 0.6 : PICK); }
    else {
      m.D = to(m.D, 1, DROP);
      if (m.state === 'drop' && m.D > 0.8) m.state = 'leap';
      if (m.state === 'leap') { m.R = to(m.R, 1, LEAP); if (m.R >= 1) { m.state = 'ride'; m.idle = 0; out.event = 'land'; } }
    }
    // the run pushes up to running speed, also uphill; the motor takes over as the rider lands
    if (inp.thr > 0 && m.state !== 'ride' && b.grounded) {
      const want = RUN_V * (m.state === 'run' ? Math.min(1, m.runT / RUN_UP) : 1);
      out.dv = Math.max(0, Math.min(14 * dt, want - b.fwd));
    }
    out.thr = inp.thr > 0 ? inp.thr * (m.state === 'ride' ? 1 : 0) : m.state === 'ride' ? inp.thr : 0;
    // steps: the legs turn with the speed (0 = right foot plants, 0.5 = left foot plants)
    const v = Math.max(0, b.fwd, m.state === 'run' ? RUN_V * 0.5 * Math.min(1, m.runT / RUN_UP) : 0);
    m.legs += (Math.min(1, v / 2.2) - m.legs) * Math.min(1, 12 * dt);
    if (m.R < 0.5) { const p = m.phase; m.phase = (p + dt * (1.1 + 0.12 * v) * Math.min(1, v / 0.6)) % 1; if (!out.event && v > 0.8 && (m.phase < p || (p < 0.5 && m.phase >= 0.5))) out.event = 'step'; }
    return out;
  };
  return m;
}
