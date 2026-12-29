// Tuning panel (lil-gui, MIT, ships with three.js): sliders for the board's feel while riding.
// Turned on with ?tune=1 in the address (also on a phone). Values are kept in this browser only
// while tuning; "Kopiera" copies them as JSON so they can be made the new defaults in the code.
import { TUNE, TUNE_DEFAULTS } from '../physics/rapier.js';

const KEY = 'hk-tune';

export async function openTuning(gameTune) {
  const { default: GUI } = await import('three/addons/libs/lil-gui.module.min.js');
  const gameDefaults = { ...gameTune };
  try { const saved = JSON.parse(localStorage.getItem(KEY) || '{}'); Object.assign(TUNE, saved.board || {}); Object.assign(gameTune, saved.game || {}); } catch { /* ignore */ }
  const save = () => localStorage.setItem(KEY, JSON.stringify({ board: TUNE, game: gameTune }));

  const gui = new GUI({ title: 'Spelkänsla' });
  gui.domElement.style.zIndex = '50';
  const add = (folder, obj, key, min, max, step, name) => folder.add(obj, key, min, max, step).name(name).onChange(save);

  const f1 = gui.addFolder('Svävning');
  add(f1, TUNE, 'springHz', 2, 10, 0.1, 'fjäder (Hz)');
  add(f1, TUNE, 'springZeta', 0.3, 2, 0.05, 'dämpning');
  add(f1, TUNE, 'hover', 0.2, 0.8, 0.01, 'höjd i fart (m)');
  add(f1, TUNE, 'hoverIdle', 0.05, 0.4, 0.01, 'höjd stilla (m)');
  const f2 = gui.addFolder('Fart');
  add(f2, TUNE, 'acc', 5, 35, 0.5, 'acceleration');
  add(f2, TUNE, 'brake', 5, 50, 1, 'broms');
  add(f2, TUNE, 'uphillAssist', 0, 1, 0.05, 'hjälp uppför');
  add(f2, TUNE, 'drag', 0.1, 1.2, 0.01, 'luftmotstånd');
  add(f2, TUNE, 'roll', 0, 0.3, 0.005, 'glidfriktion');
  add(f2, TUNE, 'keep', 1, 30, 1, 'behåll överfart (m/s)');
  add(f2, TUNE, 'rideMin', 0.5, 5, 0.1, 'spring under (m/s)');
  const f3 = gui.addFolder('Sväng och hopp');
  add(f3, TUNE, 'aLat', 5, 35, 0.5, 'max sidokraft');
  add(f3, TUNE, 'grip', 1, 15, 0.1, 'sidogrepp');
  add(f3, TUNE, 'jumpV', 2, 10, 0.1, 'hopp (m/s)');
  add(f3, TUNE, 'pump', 0, 3, 0.05, 'pumpning (x g)');
  add(f3, TUNE, 'dive', 0, 25, 0.5, 'dyk i luften (m/s²)');
  add(f3, TUNE, 'hug', 0, 25, 0.5, 'håll i marken (m/s²)');
  const f4 = gui.addFolder('Vurpor');
  add(f4, gameTune, 'knock', 5, 25, 0.5, 'stöt för vurpa (m/s)');
  add(f4, TUNE, 'softKnock', 0, 1, 0.05, 'mjuka stötar räknas');
  add(f4, gameTune, 'landTilt', 0.2, 0.9, 0.05, 'max lutning vid landning');
  const f5 = gui.addFolder('Klippning');
  add(f5, gameTune, 'cutLoss', 0, 3, 0.05, 'fartförlust (x)');

  gui.add({ copy: () => {
    const txt = JSON.stringify({ board: TUNE, game: gameTune }, null, 1);
    (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).then(() => alert('Kopierat'), () => prompt('Kopiera värdena:', txt));
  } }, 'copy').name('Kopiera värdena');
  gui.add({ reset: () => { Object.assign(TUNE, TUNE_DEFAULTS); Object.assign(gameTune, gameDefaults); localStorage.removeItem(KEY); gui.controllersRecursive().forEach((c) => c.updateDisplay()); } }, 'reset').name('Återställ');
  if (window.innerWidth < 600) gui.close();
  return gui;
}
