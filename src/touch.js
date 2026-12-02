// On-screen controls for phones and tablets.
//  - Left: a stick. Up tilts toward the tower (like W), sideways tilts left/right (A/D).
//    It is analog: a small push gives a small tilt.
//  - Right: a throttle slider. Drag to set throttle; let go and it stays (and shows
//    what the throttle assist is doing).
//  - Buttons: camera (like C) and pause.
// Uses Pointer Events, so it works with touch, pen and mouse.

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export function isTouchDevice() {
  try {
    return window.matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0 || 'ontouchstart' in window;
  } catch { return false; }
}

export class TouchControls {
  constructor(root, { onCamera, onPause }) {
    this.pitch = 0;
    this.roll = 0;
    this.thrTarget = null;
    this.el = document.createElement('div');
    this.el.id = 'touch-ui';
    this.el.innerHTML = `
      <div class="t-stick" id="t-stick" aria-label="Tilt stick">
        <div class="t-ring"></div>
        <div class="t-label t-up">Tower</div>
        <div class="t-knob" id="t-knob"></div>
      </div>
      <div class="t-thr" id="t-thr" aria-label="Throttle">
        <div class="t-track"><div class="t-fill" id="t-fill"></div><div class="t-mark" title="25%"></div></div>
        <div class="t-thumb" id="t-thumb"></div>
        <div class="t-val" id="t-val">0%</div>
        <div class="t-cap">Throttle</div>
      </div>
      <button class="t-btn" id="t-cam" type="button">Cam</button>
      <button class="t-btn" id="t-pause" type="button" aria-label="Pause">II</button>`;
    root.appendChild(this.el);
    this.stick = this.el.querySelector('#t-stick');
    this.knob = this.el.querySelector('#t-knob');
    this.thr = this.el.querySelector('#t-thr');
    this.thumb = this.el.querySelector('#t-thumb');
    this.fill = this.el.querySelector('#t-fill');
    this.val = this.el.querySelector('#t-val');
    this._wireStick();
    this._wireThrottle();
    const tap = (id, fn) => this.el.querySelector(id).addEventListener('click', (e) => { e.preventDefault(); fn(); });
    tap('#t-cam', onCamera);
    tap('#t-pause', onPause);
  }

  _wireStick() {
    let id = null, cx = 0, cy = 0;
    const R = () => this.stick.clientWidth * 0.42;
    const move = (e) => {
      const r = R();
      let dx = e.clientX - cx, dy = e.clientY - cy;
      const len = Math.hypot(dx, dy);
      if (len > r) { dx = (dx / len) * r; dy = (dy / len) * r; }
      this.knob.style.transform = `translate(${dx}px, ${dy}px)`;
      // Small dead zone, then linear: a gentle push gives a gentle tilt.
      const dz = 0.12;
      const shape = (u) => (Math.abs(u) < dz ? 0 : Math.sign(u) * (Math.abs(u) - dz) / (1 - dz));
      this.roll = shape(dx / r);
      this.pitch = shape(-dy / r);
    };
    this.stick.addEventListener('pointerdown', (e) => {
      if (id !== null) return;
      e.preventDefault();
      id = e.pointerId;
      const b = this.stick.getBoundingClientRect();
      cx = b.left + b.width / 2; cy = b.top + b.height / 2;
      try { this.stick.setPointerCapture(id); } catch { /* ignore */ }
      this.stick.classList.add('active');
      move(e);
    });
    this.stick.addEventListener('pointermove', (e) => { if (e.pointerId === id) { e.preventDefault(); move(e); } });
    const end = (e) => {
      if (e.pointerId !== id) return;
      id = null;
      this.pitch = this.roll = 0;
      this.knob.style.transform = '';
      this.stick.classList.remove('active');
    };
    this.stick.addEventListener('pointerup', end);
    this.stick.addEventListener('pointercancel', end);
  }

  _wireThrottle() {
    let id = null;
    const set = (e) => {
      const b = this.thr.querySelector('.t-track').getBoundingClientRect();
      this.thrTarget = clamp(1 - (e.clientY - b.top) / b.height, 0, 1);
      if (this.thrTarget < 0.03) this.thrTarget = 0;
    };
    this.thr.addEventListener('pointerdown', (e) => {
      if (id !== null) return;
      e.preventDefault();
      id = e.pointerId;
      try { this.thr.setPointerCapture(id); } catch { /* ignore */ }
      this.thr.classList.add('active');
      set(e);
    });
    this.thr.addEventListener('pointermove', (e) => { if (e.pointerId === id) { e.preventDefault(); set(e); } });
    const end = (e) => {
      if (e.pointerId !== id) return;
      id = null;
      this.thrTarget = null;
      this.thr.classList.remove('active');
    };
    this.thr.addEventListener('pointerup', end);
    this.thr.addEventListener('pointercancel', end);
  }

  /** Release everything (focus lost, phase change). */
  clear() {
    this.pitch = this.roll = 0;
    this.thrTarget = null;
    this.knob.style.transform = '';
    this.stick.classList.remove('active');
    this.thr.classList.remove('active');
  }

  state() {
    return { pitch: this.pitch, roll: this.roll, thrTarget: this.thrTarget };
  }

  /** Show/hide and keep the slider in step with the real throttle. */
  update(game) {
    const flying = game.phase === 'flight' && !game.paused;
    this.el.classList.toggle('off', !flying);
    if (!flying && (this.thrTarget !== null || this.pitch || this.roll)) this.clear();
    const v = game.vehicle;
    const thr = v ? v.throttle : 0;
    const shown = this.thrTarget !== null ? this.thrTarget : thr;
    this.thumb.style.bottom = `calc(${(shown * 100).toFixed(1)}% - 22px)`;
    this.fill.style.height = `${(thr * 100).toFixed(1)}%`;
    this.val.textContent = `${Math.round(thr * 100)}%${v && v.throttleAuto && this.thrTarget === null ? ' auto' : ''}`;
  }
}

const DIR = { W: 'up', S: 'down', A: 'left', D: 'right' };
const VERB = { Press: 'Push', press: 'push', Use: 'Push', use: 'push', tap: 'nudge', Tap: 'Nudge', hold: 'hold', Hold: 'Hold', holding: 'holding', Holding: 'Holding' };

/** Rewrites keyboard instructions in game text for the touch controls. */
export function touchText(s) {
  return String(s)
    .replace(/W\/A\/S\/D/g, 'the stick')
    .replace(/\(Up Arrow\)/g, '(throttle slider)')
    .replace(/Hold ↑ to throttle up/g, 'Push the throttle slider up')
    .replace(/\bS alone\b/g, 'pulling the stick down with the engines off')
    .replace(/ \(↑\)/g, '')
    .replace(/ \([1-4]\)/g, '')
    .replace(/\b(Press|press|Use|use|tap|Tap|holding|Holding|hold|Hold) ([WASD])\b/g, (m, verb, k) => `${VERB[verb]} the stick ${DIR[k]}`);
}
