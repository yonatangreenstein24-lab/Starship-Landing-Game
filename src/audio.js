// Procedural sound (Web Audio, no audio files). Like the renderer, this only reads
// game state: engine light/throttle, dynamic pressure, reentry heat, arm motion,
// destroyed/caught status and the intro timeline.
//
// Browsers only start audio after a click or key press, so the context is created
// in unlock(), called from the first user gesture. GameAudio.init(ctx) takes any
// AudioContext, which lets tests render the mix offline.
import { airDensity, TOWER, G } from './sim/constants.js';
import { pinHeight, pinPoint } from './sim/vehicle.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const MASTER = 0.7;

export class GameAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    try { this.muted = localStorage.getItem('sl-muted') === '1'; } catch { /* storage unavailable */ }
    this.dbg = {};
    this._beepT = 0;
    this._rcsT = 0;
    this._prevVeh = null;
    this._prevDestroyed = false;
    this._prevFlash = 0;
    this._prevIgnite = false;
    this._prevArms = null;
  }

  /** 'locked' until a gesture has started the context, then 'on' or 'off' (muted). */
  get status() {
    if (!this.ctx || this.ctx.state !== 'running') return 'locked';
    return this.muted ? 'off' : 'on';
  }

  unlock() {
    try {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        this.init(new AC());
      }
      if (this.ctx.state === 'suspended') this.ctx.resume();
    } catch (err) { console.warn('audio unavailable', err); }
  }

  toggleMute() {
    this.muted = !this.muted;
    try { localStorage.setItem('sl-muted', this.muted ? '1' : '0'); } catch { /* ignore */ }
    if (this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : MASTER, this.ctx.currentTime, 0.03);
    return this.muted;
  }

  init(ctx) {
    this.ctx = ctx;
    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : MASTER;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16; comp.knee.value = 12; comp.ratio.value = 6;
    comp.attack.value = 0.004; comp.release.value = 0.25;
    master.connect(comp); comp.connect(ctx.destination);
    this.master = master;

    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let seed = 12345;
    for (let i = 0; i < len; i++) { seed = (seed * 16807) % 2147483647; d[i] = (seed / 2147483647) * 2 - 1; }
    this.noiseBuf = buf;

    const noise = () => { const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true; s.start(0, Math.random() * 1.5); return s; };
    const filt = (type, f, q = 0.7) => { const n = ctx.createBiquadFilter(); n.type = type; n.frequency.value = f; n.Q.value = q; return n; };
    const gain = (v = 0) => { const g = ctx.createGain(); g.gain.value = v; return g; };
    const chain = (...nodes) => { for (let i = 0; i < nodes.length - 1; i++) nodes[i].connect(nodes[i + 1]); return nodes[nodes.length - 1]; };

    // Engines: filtered roar, low saw body, high crackle.
    this.eLP = filt('lowpass', 300); this.eG = gain();
    chain(noise(), this.eLP, this.eG, master);
    this.o1 = ctx.createOscillator(); this.o1.type = 'sawtooth'; this.o1.frequency.value = 44;
    this.o2 = ctx.createOscillator(); this.o2.type = 'sawtooth'; this.o2.frequency.value = 67;
    const oLP = filt('lowpass', 190); this.oG = gain();
    this.o1.connect(oLP); this.o2.connect(oLP); chain(oLP, this.oG, master);
    this.o1.start(); this.o2.start();
    this.cG = gain(); chain(noise(), filt('highpass', 1800), this.cG, master);
    // Air rushing past
    this.wBP = filt('bandpass', 400, 0.5); this.wG = gain();
    chain(noise(), this.wBP, this.wG, master);
    // Reentry roar
    this.hG = gain(); chain(noise(), filt('lowpass', 480), this.hG, master);
    // Tower arm servos
    this.sO = ctx.createOscillator(); this.sO.type = 'sawtooth'; this.sO.frequency.value = 140;
    this.sG = gain(); chain(this.sO, filt('lowpass', 650), this.sG, master);
    this.sO.start();
  }

  // ------------------------------------------------------------ continuous mix

  update(dt, game, info = {}) {
    if (!this.ctx) return;
    const ctx = this.ctx, now = ctx.currentTime;
    const silent = this.muted || game.paused || info.focus === false;
    this.master.gain.setTargetAtTime(silent ? 0 : MASTER, now, 0.05);
    const cam = info.camPos || null;
    const intro = game.intro;
    const v = game.vehicle;
    const tc = 0.07;

    let lit = false, thr = 0, dist = 250, dens = 1, q = 0, heat = 0, camY = cam ? cam.y : 0;

    if (intro) {
      const b = intro.booster, s = intro.ship;
      lit = b.lit || s.lit;
      thr = Math.max(b.lit ? b.throttle : 0, s.lit ? s.throttle : 0);
      const p = b.lit ? b.pos : s.pos;
      if (cam) dist = Math.hypot(cam.x - p.x, cam.y - p.y, cam.z - p.z);
      if (intro.booster.lit && !this._prevIgnite) this.thump(0.45, 1.0);
      this._prevIgnite = intro.booster.lit;
      if (intro.flash > 0 && this._prevFlash <= 0) { this.thump(0.7, 1.4); this.hiss(0.3, 0.6); }
      this._prevFlash = intro.flash;
    } else if (v) {
      if (v !== this._prevVeh) { this._prevVeh = v; this._prevDestroyed = v.destroyed; this._prevArms = null; }
      this._prevFlash = 0; this._prevIgnite = false;
      if (cam) dist = Math.hypot(cam.x - v.pos.x, cam.y - v.pos.y, cam.z - v.pos.z);
      dens = airDensity(v.pos.y);
      q = v.q; heat = v.heat;
      lit = v.lit && !v.destroyed; thr = v.throttle;
      const att = clamp(1 / (1 + dist / 160), 0.08, 1);
      if (v.destroyed && !this._prevDestroyed) { this.explosion(0.5 + 0.5 * att); }
      this._prevDestroyed = v.destroyed;
      if (v.destroyed) heat = 0;
      if (game.phase === 'flight') this._warnings(dt, game, v, att);
      if (v.kind === 'ship' && !v.flipped && (v.flipping || v.flipAutoActive) && !v.destroyed) {
        this._rcsT -= dt;
        if (this._rcsT <= 0) { this._rcsT = 0.22 + Math.random() * 0.3; this.hiss(0.12 * att, 0.3); }
      }
    } else {
      this._prevVeh = null;
    }

    const att = clamp(1 / (1 + dist / 160), 0.08, 1);
    const thin = 0.3 + 0.7 * dens;
    const level = lit ? (0.12 + 0.6 * thr) * att * thin : 0;
    this.eG.gain.setTargetAtTime(level * 0.9, now, tc);
    this.eLP.frequency.setTargetAtTime(200 + 1100 * thr, now, tc);
    this.oG.gain.setTargetAtTime(level * 0.5, now, tc);
    this.o1.frequency.setTargetAtTime(40 + 26 * thr, now, 0.15);
    this.o2.frequency.setTargetAtTime(62 + 30 * thr, now, 0.15);
    this.cG.gain.setTargetAtTime(level * 0.3 * (0.5 + Math.random() * 0.5), now, 0.02);

    let wind = Math.pow(clamp(q / 9000, 0, 1), 0.7) * 0.55;
    if (camY < 400) wind = Math.max(wind, 0.035);
    this.wG.gain.setTargetAtTime(wind, now, 0.2);
    this.wBP.frequency.setTargetAtTime(300 + 900 * wind, now, 0.2);
    this.hG.gain.setTargetAtTime(heat * 0.45, now, 0.2);

    // Arm servos: loudness follows how fast the arms are swinging.
    let servo = 0;
    const t = game.tower;
    if (t && this._prevArms && dt > 0) {
      const sp = (Math.abs(t.angle[0] - this._prevArms[0]) + Math.abs(t.angle[1] - this._prevArms[1])) / 2 / dt;
      const d2 = cam ? Math.hypot(cam.x - TOWER.faceX, cam.y - t.top, cam.z) : 150;
      servo = clamp(sp / 0.25, 0, 1) * 0.08 * clamp(1 / (1 + d2 / 200), 0.1, 1);
      this.sO.frequency.setTargetAtTime(120 + clamp(sp, 0, 0.5) * 220, now, 0.1);
    }
    if (t) this._prevArms = [t.angle[0], t.angle[1]];
    this.sG.gain.setTargetAtTime(servo, now, 0.05);

    this.dbg = { engine: level, wind, heat: heat * 0.45, servo, muted: this.muted, silent, state: ctx.state };
  }

  _warnings(dt, game, v, att) {
    this._beepT -= dt;
    if (this._beepT > 0 || v.caught) return;
    const h = pinHeight(v) - game.tower.top;
    const descent = -v.vel.y;
    const pp = pinPoint(v);
    const nearTower = Math.hypot(pp.x, pp.z) < 90;
    const safe = Math.sqrt(Math.max(0, 2 * 0.55 * (v.spec.aMax - G) * h));
    if (nearTower && h > 0 && h < 400 && descent > safe * 1.4 + 6) {
      this.beep(990, 0.08, 0.16); this._beepT = 0.32;
    } else if (v.lit && v.fuel > 0 && v.fuel < 0.15) {
      this.beep(660, 0.14, 0.13); this._beepT = 0.9;
    }
  }

  // ------------------------------------------------------------ one-shots

  onEvent(ev) {
    if (!this.ctx) return;
    if (ev.type === 'assist') this.tick(ev.on);
    else if (ev.type === 'caught') {
      this.clank(); this.chime(0.25);
    }
  }

  _env(g, t0, peak, attack, dur) {
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  }

  _noiseShot(type, f0, f1, vol, attack, dur, t0) {
    const c = this.ctx;
    const s = c.createBufferSource(); s.buffer = this.noiseBuf; s.loop = true;
    const f = c.createBiquadFilter(); f.type = type;
    f.frequency.setValueAtTime(f0, t0); f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + dur);
    const g = c.createGain(); this._env(g, t0, vol, attack, dur);
    s.connect(f); f.connect(g); g.connect(this.master);
    s.start(t0, Math.random()); s.stop(t0 + dur + 0.05);
  }

  _toneShot(type, f0, f1, vol, attack, dur, t0) {
    const c = this.ctx;
    const o = c.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f0, t0); o.frequency.exponentialRampToValueAtTime(Math.max(10, f1), t0 + dur);
    const g = c.createGain(); this._env(g, t0, vol, attack, dur);
    o.connect(g); g.connect(this.master);
    o.start(t0); o.stop(t0 + dur + 0.05);
  }

  thump(vol, dur, t0 = this.ctx.currentTime) {
    this._noiseShot('lowpass', 900, 50, vol, 0.015, dur, t0);
    this._toneShot('sine', 95, 30, vol * 0.9, 0.01, dur * 0.8, t0);
  }

  explosion(vol = 1) {
    const t0 = this.ctx.currentTime;
    this.thump(vol, 2.4, t0);
    this._noiseShot('highpass', 3500, 700, vol * 0.3, 0.02, 1.0, t0);
    this._noiseShot('lowpass', 500, 80, vol * 0.4, 0.3, 3.0, t0 + 0.2);
  }

  clank(vol = 0.7) {
    const t0 = this.ctx.currentTime;
    this._noiseShot('highpass', 2500, 2000, vol * 0.5, 0.002, 0.06, t0);
    this._toneShot('triangle', 310, 300, vol * 0.4, 0.002, 0.55, t0);
    this._toneShot('triangle', 467, 455, vol * 0.3, 0.002, 0.4, t0);
    this._toneShot('sine', 70, 55, vol * 0.7, 0.004, 0.25, t0);
  }

  chime(delay = 0) {
    const t0 = this.ctx.currentTime + delay;
    this._toneShot('sine', 660, 660, 0.14, 0.01, 0.35, t0);
    this._toneShot('sine', 880, 880, 0.14, 0.01, 0.5, t0 + 0.14);
  }

  hiss(vol, dur) { this._noiseShot('highpass', 3200, 2200, vol, 0.03, dur, this.ctx.currentTime); }

  beep(freq, dur, vol) { this._toneShot('sine', freq, freq, vol, 0.005, dur, this.ctx.currentTime); }

  tick(on) { this._toneShot('sine', on ? 1500 : 900, on ? 1500 : 900, 0.12, 0.003, 0.05, this.ctx.currentTime); }
}
