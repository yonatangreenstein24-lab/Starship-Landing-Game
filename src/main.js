// App wiring: game state + keyboard + HUD + renderer, and the frame loop.
import { Game } from './sim/mission.js';
import { Input } from './input.js';
import { Hud } from './ui/hud.js';
import { GameRenderer } from './render/renderer.js';
import { GameAudio } from './audio.js';
import { TouchControls, isTouchDevice } from './touch.js';

/* global __BUILD__ */
const BUILD = typeof __BUILD__ !== 'undefined' ? __BUILD__ : 'dev';

const canvas = document.getElementById('game');
const game = new Game();
const input = new Input(window);
const view = { camera: 'follow' };
const focus = { has: true };
let manual = false;
let renderPaused = false;
let renderer = null;
let renderError = null;

// Phones and tablets get the touch layout, on-screen controls and lighter graphics.
const touchMode = isTouchDevice();
if (touchMode) document.body.classList.add('touch');

try {
  renderer = new GameRenderer(canvas, { mobile: touchMode });
} catch (err) {
  renderError = err;
  console.error(err);
}

// Difficulty is remembered between visits (per browser); the game works the same without storage.
// New players (and everyone once, after Beginner was added) start on Beginner.
const DIFF_KEY = 'starship-landing-difficulty-v2';
game.setDifficulty('beginner');
try { const saved = localStorage.getItem(DIFF_KEY); if (saved) game.setDifficulty(saved); } catch { /* storage unavailable */ }

const actions = {
  setDifficulty: (key) => { game.setDifficulty(key); try { localStorage.setItem(DIFF_KEY, game.difficulty); } catch { /* ignore */ } },
  skip: () => game.skipIntro(),
  start: () => { game.paused = false; game.startFlight(); },
  retry: () => { game.paused = false; game.retry(); },
  restart: () => { game.paused = false; game.restartMission(); },
  continue: () => game.continue(),
  toggleAssist: (name) => game.toggleAssist(name),
  resume: () => { game.paused = false; },
  refocus: () => { try { canvas.focus({ preventScroll: true }); } catch { /* ignore */ } },
};
const hud = new Hud(actions, { touch: touchMode });
let touch = null;
if (touchMode) {
  touch = new TouchControls(document.body, {
    onCamera: () => { view.camera = view.camera === 'follow' ? 'tower' : 'follow'; },
    onPause: () => { if (game.phase === 'flight') game.paused = !game.paused; },
  });
}
const audio = new GameAudio();
// Browsers only allow sound after a gesture: start it on the first key press or click.
const unlockAudio = () => audio.unlock();
window.addEventListener('keydown', unlockAudio, true);
window.addEventListener('pointerdown', unlockAudio, true);
const sndBtn = document.getElementById('snd-btn');
sndBtn.addEventListener('click', (e) => {
  e.preventDefault();
  if (audio.status === 'locked') audio.unlock(); else audio.toggleMute();
  actions.refocus();
});
const SND_LABEL = touchMode
  ? { locked: 'Sound off · tap to enable', on: 'Sound on', off: 'Sound muted' }
  : { locked: 'Sound off · click or press a key', on: 'Sound on · M', off: 'Sound muted · M' };
function updateSoundButton() {
  const st = audio.status;
  if (sndBtn.dataset.st !== st) { sndBtn.dataset.st = st; sndBtn.textContent = SND_LABEL[st]; }
}
document.getElementById('build-tag').textContent = `build ${BUILD}`;

canvas.addEventListener('pointerdown', () => actions.refocus());

const ASSIST_KEYS = { Digit1: 'stability', Digit2: 'throttle', Digit3: 'approach', Digit4: 'flip', Numpad1: 'stability', Numpad2: 'throttle', Numpad3: 'approach', Numpad4: 'flip' };

input.onPress((code) => {
  if (code === '__blur__') {
    if (touch) touch.clear();
    if (game.phase === 'flight') game.paused = true;
    return;
  }
  const ph = game.phase;
  if (ASSIST_KEYS[code]) { game.toggleAssist(ASSIST_KEYS[code]); return; }
  switch (code) {
    case 'KeyM':
      if (audio.status === 'locked') audio.unlock(); else audio.toggleMute();
      break;
    case 'KeyC':
      view.camera = view.camera === 'follow' ? 'tower' : 'follow';
      break;
    case 'Space':
      if (ph === 'intro') game.skipIntro();
      else if (ph === 'briefing') actions.start();
      break;
    case 'Enter':
    case 'NumpadEnter':
      if (game.paused) actions.resume();
      else if (ph === 'intro') game.skipIntro();
      else if (ph === 'briefing') actions.start();
      else if (ph === 'caught' || ph === 'interlude') game.continue();
      else if (ph === 'crashed') actions.retry();
      else if (ph === 'complete') actions.restart();
      break;
    case 'KeyR':
      if (ph === 'crashed') actions.retry();
      break;
    case 'KeyP':
    case 'Escape':
      if (ph === 'flight') game.paused = !game.paused;
      break;
    default:
  }
});

// Keyboard and touch controls combined.
function controlState() {
  const k = input.state();
  if (!touch) return k;
  const t = touch.state();
  return {
    pitch: Math.max(-1, Math.min(1, k.pitch + t.pitch)),
    roll: Math.max(-1, Math.min(1, k.roll + t.roll)),
    thrUp: k.thrUp, thrDown: k.thrDown,
    thrTarget: t.thrTarget,
  };
}

let eventIdx = 0;
function drainEvents() {
  // game.events is a rolling buffer; deliver anything new to the HUD.
  const evs = game.events;
  if (eventIdx > evs.length) eventIdx = 0;
  for (; eventIdx < evs.length; eventIdx++) { hud.onEvent(evs[eventIdx], game); audio.onEvent(evs[eventIdx]); }
  if (evs.length > 48) { evs.splice(0, evs.length - 8); eventIdx = evs.length; }
}

let last = performance.now();
let simClock = 0;
function frame(now) {
  const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
  last = now;
  focus.has = touchMode || document.hasFocus();
  if (!manual) game.step(dt, controlState());
  drainEvents();
  const rdt = manual ? Math.max(0, simClock) : dt;
  simClock = 0;
  if (renderer && !renderPaused) {
    try { renderer.render(game, view, rdt); } catch (err) { console.error(err); renderError = err; renderer = null; }
  }
  audio.update(dt, game, { camPos: renderer ? renderer.camera.position : null, focus: focus.has });
  updateSoundButton();
  if (touch) touch.update(game);
  hud.update(game, view, focus);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Hooks for automated tests: drive the same game through real keyboard events.
window.__starship = {
  game, view, input, audio, GameAudio, touch, touchMode, build: BUILD,
  controlState,
  get renderError() { return renderError ? String(renderError) : null; },
  get renderer() { return renderer; },
  renderStats: () => (renderer ? renderer.stats() : null),
  setManual(on) { manual = !!on; },
  setRenderPaused(on) { renderPaused = !!on; },
  advance(seconds, step = 1 / 60) {
    let t = 0;
    while (t < seconds - 1e-9) { game.step(step, controlState()); t += step; }
    simClock += seconds;
    drainEvents();
  },
  snapshot: () => game.snapshot(),
};
