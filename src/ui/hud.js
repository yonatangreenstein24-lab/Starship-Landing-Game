// HUD and overlays (DOM). Reads game state each frame; never changes flight
// state itself except through the action callbacks it is given.

import { TOWER, VEHICLES, ASSIST_INFO, DIFFICULTY, DEG } from '../sim/constants.js';
import { pinHeight, pinPoint, tiltFromVertical, bodyAxis } from '../sim/vehicle.js';

import { touchText } from '../touch.js';

const $ = (id) => document.getElementById(id);

export function fmtClock(sec) {
  const sign = sec < 0 ? '−' : '+';
  const s = Math.abs(Math.floor(sec));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const p = (n) => String(n).padStart(2, '0');
  return `T${sign}${p(h)}:${p(m)}:${p(r)}`;
}

const KEYS = [
  ['W / S', 'Tilt toward / away from the tower'],
  ['A / D', 'Tilt left / right'],
  ['↑ / ↓', 'Raise / lower throttle (hold); it stays where you leave it'],
  ['C', 'Switch follow camera ↔ tower camera'],
  ['1 – 4', 'Toggle flight assists'],
  ['M', 'Mute / unmute sound'],
  ['P / Esc', 'Pause'],
];

const TOUCH_KEYS = [
  ['Left stick', 'Push up to tilt toward the tower, down to tilt away, sideways to tilt left/right'],
  ['Right slider', 'Drag to set throttle; let go and it stays there'],
  ['Cam', 'Switch follow camera ↔ tower camera'],
  ['II', 'Pause (flight assists are in the pause menu)'],
];

export class Hud {
  constructor(actions, { touch = false } = {}) {
    this.actions = actions;
    this.touch = touch;
    this.t = touch ? touchText : (x) => x;
    this.toastUntil = 0;
    this.lastPhase = null;
    this.lastStage = null;
    this.alignCanvas = $('align-canvas');
    this.actx = this.alignCanvas.getContext('2d');
    this._buildStatic();
    this._wire();
  }

  _buildStatic() {
    const keyHtml = (this.touch ? TOUCH_KEYS : KEYS).map(([k, t]) => `<kbd>${k}</kbd><span>${t}</span>`).join('');
    $('brief-keys').innerHTML = keyHtml;
    $('pause-keys').innerHTML = keyHtml;
    const side = $('hud-assists');
    side.innerHTML = Object.entries(ASSIST_INFO).map(([name, a]) =>
      `<button class="as clickable" type="button" data-assist="${name}" title="${this.t(a.text)}"><kbd>${a.key}</kbd>${a.label}<span class="st"></span></button>`).join('');
    for (const id of ['brief-assists', 'pause-assists']) {
      $(id).innerHTML = Object.entries(ASSIST_INFO).map(([name, a]) =>
        `<button class="assist-item" type="button" data-assist="${name}"><kbd>${a.key}</kbd><span class="nm">${a.label} assist<span class="st"></span></span><span class="ex">${this.t(a.text)}</span></button>`).join('');
    }
    for (const id of ['brief-diff', 'pause-diff']) {
      $(id).innerHTML = Object.values(DIFFICULTY).map((d) =>
        `<button class="diff-item" type="button" data-diff="${d.key}" aria-pressed="false"><span class="nm">${d.label}</span><span class="ex">${d.text}</span></button>`).join('');
    }
    this.limitsFor = null;
  }

  // Catch limits for the current difficulty (the same numbers the catch check uses).
  _limits(rules) {
    if (this.limitsFor === rules) return;
    this.limitsFor = rules;
    const n = (x) => (Math.round(x * 10) / 10).toString();
    const lim = [
      ['Centre', `±${n(rules.catchZTol)} m`],
      ['Along rails', `±${n(rules.catchXTol)} m`],
      ['Descent', `< ${n(rules.maxDescent)} m/s`],
      ['Tilt', `< ${Math.round(rules.maxTilt / DEG)}°`],
    ];
    $('brief-limits').innerHTML = lim.map(([a, b]) => `<div><span class="label">${a}</span><b>${b}</b></div>`).join('');
  }

  _wire() {
    const a = this.actions;
    const on = (id, fn) => $(id).addEventListener('click', (e) => { e.preventDefault(); fn(); a.refocus(); });
    on('btn-skip', a.skip);
    on('btn-start', a.start);
    on('btn-retry', a.retry);
    on('btn-continue', a.continue);
    on('btn-interlude-skip', a.continue);
    on('btn-resume', a.resume);
    for (const id of ['btn-restart-brief', 'btn-restart-crash', 'btn-restart-win', 'btn-restart-pause']) on(id, a.restart);
    document.querySelectorAll('[data-assist]').forEach((el) =>
      el.addEventListener('click', (e) => { e.preventDefault(); a.toggleAssist(el.dataset.assist); a.refocus(); }));
    document.querySelectorAll('[data-diff]').forEach((el) =>
      el.addEventListener('click', (e) => { e.preventDefault(); a.setDifficulty(el.dataset.diff); a.refocus(); }));
    $('focus-card').addEventListener('click', () => a.refocus());
  }

  toast(title, text, ms = 3200) {
    const el = $('hud-toast');
    el.innerHTML = `<b>${title}</b>${text}`;
    el.hidden = false;
    this.toastUntil = performance.now() + ms;
  }

  onEvent(ev, game) {
    if (ev.type === 'assist') {
      const info = ASSIST_INFO[ev.name];
      this.toast(`${info.label} assist ${ev.on ? 'on' : 'off'}`, this.t(info.text));
    } else if (ev.type === 'difficulty') {
      const d = DIFFICULTY[ev.key];
      this.toast(`Difficulty: ${d.label}`, d.text);
    } else if (ev.type === 'bump') {
      this.toast(ev.kind === 'tower' ? 'Bumped the tower' : 'Bumped an arm',
        ev.kind === 'tower' ? 'Back away from it and go round to the sea side: the arms point out to sea.' : this.touch ? 'Slide back over the gap with the stick before you come down to arm height.' : 'Slide back over the gap (A/D) before you come down to arm height.');
    } else if (ev.type === 'fuel-out') {
      this.toast('Out of propellant', 'The engines have shut down.');
    }
  }

  update(game, view, focus) {
    const ph = game.phase;
    const v = game.vehicle;
    const flying = ph === 'flight';
    const showFlightHud = v && (ph === 'flight' || ph === 'briefing' || ph === 'caught' || ph === 'crashed' || ph === 'complete');

    $('ov-intro').hidden = ph !== 'intro';
    $('ov-brief').hidden = ph !== 'briefing' || game.paused;
    $('ov-crash').hidden = ph !== 'crashed' || game.phaseT < 1.2;
    $('ov-caught').hidden = ph !== 'caught' || game.phaseT < 1.6;
    $('ov-interlude').hidden = ph !== 'interlude';
    $('ov-complete').hidden = ph !== 'complete' || game.phaseT < 2.0;
    $('ov-pause').hidden = !game.paused || !focus.has;
    $('ov-focus').hidden = focus.has || ph === 'intro';

    $('hud-clock').hidden = ph === 'intro';
    $('hud-status').hidden = !showFlightHud;
    $('hud-telemetry').hidden = !showFlightHud;
    $('hud-align').hidden = !(showFlightHud && ph !== 'briefing');
    $('hud-assists').hidden = !(flying || ph === 'crashed');

    if (performance.now() > this.toastUntil) $('hud-toast').hidden = true;

    // Clock / stage
    $('clock').textContent = fmtClock(game.missionTime);
    $('stage-label').firstChild.textContent = game.stage === 'booster' ? 'Super Heavy · booster return' : 'Starship V3 · ship return';
    $('credit').hidden = !game.checkpoint.boosterCaught;

    if (ph !== this.lastPhase || game.stage !== this.lastStage) this._onPhase(game);
    this.lastPhase = ph; this.lastStage = game.stage;

    if (ph === 'intro') {
      const ip = game.intro;
      $('intro-caption').textContent = ip ? ip.caption : '';
    }
    if (ph === 'interlude') $('interlude-clock').textContent = fmtClock(game.missionTime);

    // Assist chips
    this._limits(game.rules);
    document.querySelectorAll('[data-diff]').forEach((el) => {
      const on = el.dataset.diff === game.difficulty;
      el.classList.toggle('on', on);
      el.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    document.querySelectorAll('[data-assist]').forEach((el) => {
      const onA = game.assists[el.dataset.assist];
      el.classList.toggle('on', onA); el.classList.toggle('off', !onA);
      const st = el.querySelector('.st'); if (st) st.textContent = onA ? 'ON' : 'OFF';
      if (el.dataset.assist === 'flip') el.style.opacity = game.stage === 'ship' ? '' : '0.55';
    });

    $('cam-pill').firstChild.textContent = view.camera === 'follow' ? 'Follow cam ' : 'Tower cam ';

    if (!v) return;
    this._telemetry(game, v);
    if (!$('hud-align').hidden) this._align(game, v);
    this._prompt(game, v);
  }

  _onPhase(game) {
    const ph = game.phase;
    if (ph === 'briefing') this._fillBrief(game);
    if (ph === 'crashed' && game.outcome) {
      const o = game.outcome;
      $('crash-eyebrow').textContent = `${VEHICLES[o.stage].name} lost`;
      $('crash-reason').textContent = o.reason;
      $('crash-detail').textContent = this.t(o.detail);
      $('crash-credit').hidden = !(o.stage === 'ship' && game.checkpoint.boosterCaught);
    }
    if (ph === 'caught') $('caught-stats').innerHTML = statsHtml(game.checkpoint.booster);
    if (ph === 'complete') {
      const b = game.checkpoint.booster, s = game.checkpoint.ship;
      if (!b || !s) return;
      $('complete-stats').innerHTML =
        `<div><span class="label">Booster offset</span><b>${b.offset.toFixed(1)} m</b></div>` +
        `<div><span class="label">Booster descent</span><b>${b.descent.toFixed(1)} m/s</b></div>` +
        `<div><span class="label">Ship offset</span><b>${s.offset.toFixed(1)} m</b></div>` +
        `<div><span class="label">Ship descent</span><b>${s.descent.toFixed(1)} m/s</b></div>` +
        `<div><span class="label">Ship fuel left</span><b>${Math.round(s.fuel * 100)}%</b></div>`;
      const offAll = (a) => !a.stability && !a.throttle && !a.approach && (a.flip === false);
      const assistsUsed = (a) => Object.entries(a).filter(([, x]) => x).map(([k]) => ASSIST_INFO[k].label).join(', ') || 'none';
      const dl = (r) => (DIFFICULTY[r.difficulty] || DIFFICULTY.normal).label;
      const diffText = dl(b) === dl(s) ? `Difficulty: ${dl(s)}.` : `Difficulty: booster ${dl(b)}, ship ${dl(s)}.`;
      $('complete-assists').textContent = (offAll(b.assists) && offAll(s.assists)
        ? 'Flown with every flight assist off.'
        : `Assists at the catch: booster ${assistsUsed(b.assists)}; ship ${assistsUsed(s.assists)}.`) + ` ${diffText}`;
    }
  }

  _fillBrief(game) {
    const ship = game.stage === 'ship';
    $('brief-eyebrow').textContent = ship ? 'Vehicle 2 of 2 · booster caught ✓' : 'Vehicle 1 of 2';
    $('brief-title').textContent = ship ? 'Catch Starship V3' : 'Catch Super Heavy';
    $('brief-text').textContent = this.t(ship
      ? 'Starship is starting its reentry about 16 km up, belly-first behind its heat shield. Glide with W/A/S/D to line up a little short of the tower (S alone brakes the glide), then flip upright: Flip assist does it for you, or raise throttle above 25% and hold S. Then fly the landing burn into the open arms.'
      : 'Super Heavy has finished its boostback and is falling back toward the launch site from 11 km. Steer with the grid fins, let the landing burn slow you down, and hover into the gap between the chopsticks. The arms close on their own.');
  }

  _telemetry(game, v) {
    const alt = v.pos.y;
    $('tm-name').textContent = v.spec.name;
    $('v-alt').innerHTML = alt >= 1000 ? `${(alt / 1000).toFixed(2)}<small>km</small>` : `${Math.max(0, alt).toFixed(0)}<small>m</small>`;
    const desc = -v.vel.y;
    $('v-desc').innerHTML = `${desc.toFixed(desc < 20 ? 1 : 0)}<small>m/s</small>`;
    const hs = Math.hypot(v.vel.x, v.vel.z);
    $('v-hs').innerHTML = `${hs.toFixed(hs < 20 ? 1 : 0)}<small>m/s</small>`;
    $('v-thr').innerHTML = `${Math.round(v.throttle * 100)}<small>%</small>`;
    $('b-thr').style.width = `${v.throttle * 100}%`;
    $('thr-auto').hidden = !v.throttleAuto;
    $('v-fuel').innerHTML = `${Math.round(v.fuel * 100)}<small>%</small>`;
    $('b-fuel').style.width = `${v.fuel * 100}%`;
    const tilt = v.kind === 'ship' && !v.flipped ? (v.theta / DEG) : tiltFromVertical(v) / DEG;
    $('v-tilt').innerHTML = `${tilt.toFixed(0)}<small>°</small>`;
    const h = pinHeight(v) - game.tower.top;
    const near = h < 400 && Math.hypot(pinPoint(v).x, pinPoint(v).z) < 300;
    $('g-pins').hidden = !near;
    $('v-pins').innerHTML = `${h >= 0 ? '+' : ''}${h.toFixed(h < 50 ? 1 : 0)}<small>m</small>`;
    const close = h < 40;
    const R = game.rules;
    cls('g-desc', close && desc > R.maxDescent ? 'bad' : close && desc > 0 && desc <= R.maxDescent ? 'good' : '');
    cls('g-hs', close && hs > R.maxHoriz ? 'warn' : '');
    cls('g-fuel', v.fuel < 0.15 ? 'bad' : v.fuel < 0.3 ? 'warn' : '');
    cls('g-tilt', close && tiltFromVertical(v) > R.maxTilt ? 'warn' : '');
    $('tm-phase').textContent = phaseName(game, v);

    const t = game.tower;
    const pill = $('tower-pill');
    pill.className = `pill ${t.status}`;
    const top = t.top.toFixed(0);
    $('tower-text').textContent = {
      standby: `Tower standby · arms ${top} m`,
      ready: `Tower ready · arms open at ${top} m`,
      closing: 'Arms closing',
      caught: 'Caught',
      missed: 'No catch',
    }[t.status];
    const w = $('warp-pill');
    const tw = game.timeWarp;
    w.hidden = !(game.phase === 'flight' && (tw > 1.05 || tw < 0.95));
    w.textContent = tw < 0.95 ? `Slow motion ×${tw.toFixed(1)}` : `Time ×${tw.toFixed(1)}`;
  }

  _prompt(game, v) {
    const main = $('prompt-main'), sub = $('prompt-sub'), box = $('hud-prompt');
    let m = '', s = '', c = '';
    if (game.phase === 'flight') {
      const h = pinHeight(v) - game.tower.top;
      if (v.kind === 'ship' && !v.flipped) {
        const start = Math.max(560, -v.vel.y * 8.5);
        if (!game.assists.flip) {
          if (v.flipping) { m = 'Flipping'; s = 'Keep holding S · tap W to stop the swing once upright'; c = 'rail'; }
          else if (h < start + 500) { m = h < start ? 'Flip now' : 'Flip soon'; s = v.throttle > 0.25 ? 'Engines lit · hold S to swing upright' : 'Raise throttle (↑) above 25%, then hold S'; c = h < start ? 'bad' : 'rail'; }
        } else if (v.flipAutoActive) { m = 'Flip'; s = 'Flip assist is swinging Starship upright'; c = 'rail'; }
        else if (h < 4000 && v.pos.x < 40) { s = 'Flip carries you forward: stay a little short of the tower until the flip'; }
      } else if (v.outOfFuel) {
        m = 'Out of propellant'; c = 'bad';
      } else if (!game.assists.throttle && h < 2600 && h > 30 && -v.vel.y > 30 && v.throttle < 0.3 && v.flipped) {
        m = 'Landing burn'; s = 'Hold ↑ to throttle up'; c = 'rail';
      } else if (h < 30 && h > -2 && game.tower.capture) {
        m = 'In the gap'; s = 'Ease down · stay level'; c = 'go';
      }
    }
    if (game.phase === 'caught' || game.phase === 'complete') { m = 'Catch!'; c = 'go'; }
    main.textContent = m; main.className = c;
    s = this.t(s);
    sub.textContent = s; sub.hidden = !s;
    box.hidden = !m && !s;
  }

  // Simple catch guide: the box is where the pins must land, the dot is where they are now.
  // Up = toward the tower, right = your right when you face the tower (D).
  _align(game, v) {
    const R = game.rules;
    const ctx = this.actx;
    const W = this.alignCanvas.width, H = this.alignCanvas.height;
    const pp = pinPoint(v);
    const ex = pp.x - TOWER.catchX, ez = pp.z;
    const RANGE = 40; // metres from the box to the edge of the guide
    const sc = (W * 0.5 - 24) / RANGE;
    const cx = W / 2, cy = H / 2;
    const inBox = Math.abs(ex) <= R.catchXTol && Math.abs(ez) <= R.catchZTol;
    const dist = Math.hypot(ex, ez);
    const near = dist < 60;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(0,0,0,0.3)'; ctx.fillRect(0, 0, W, H);
    // crosshair
    ctx.strokeStyle = 'rgba(255,255,255,0.12)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(cx, 12); ctx.lineTo(cx, H - 12); ctx.moveTo(12, cy); ctx.lineTo(W - 12, cy); ctx.stroke();
    // target box (same size the catch check uses)
    const bw = R.catchZTol * 2 * sc, bh = R.catchXTol * 2 * sc;
    ctx.fillStyle = inBox ? 'rgba(95,220,143,0.28)' : 'rgba(242,194,48,0.16)';
    ctx.strokeStyle = inBox ? '#5fdc8f' : '#f2c230'; ctx.lineWidth = 4;
    ctx.fillRect(cx - bw / 2, cy - bh / 2, bw, bh);
    ctx.strokeRect(cx - bw / 2, cy - bh / 2, bw, bh);
    // your dot (pinned to the edge, drawn hollow, when you are off the guide)
    let dx = cx - ez * sc, dy = cy + ex * sc;
    const lim = W / 2 - 22;
    const off = Math.abs(dx - cx) > lim || Math.abs(dy - cy) > lim;
    dx = cx + Math.max(-lim, Math.min(lim, dx - cx));
    dy = cy + Math.max(-lim, Math.min(lim, dy - cy));
    ctx.lineWidth = 5;
    ctx.strokeStyle = inBox ? '#5fdc8f' : '#ffffff';
    ctx.fillStyle = inBox ? '#5fdc8f' : '#ffffff';
    ctx.beginPath(); ctx.arc(dx, dy, 13, 0, Math.PI * 2);
    if (off) ctx.stroke(); else ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.55)'; ctx.font = '600 22px "Barlow Condensed", sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('TOWER', cx, 26);

    // One line that says what to do.
    const msg = $('align-msg');
    const parts = [];
    if (dist > 400) {
      parts.push(`${(dist / 1000).toFixed(dist > 1000 ? 1 : 2)} km to go`);
    } else if (inBox) {
      parts.push('Hold here');
    } else {
      const fb = Math.abs(ex) > R.catchXTol ? (ex > 0 ? `↑ ${Math.round(Math.abs(ex))} m${this.touch ? '' : '  W'}` : `↓ ${Math.round(Math.abs(ex))} m${this.touch ? '' : '  S'}`) : '';
      const lr = Math.abs(ez) > R.catchZTol ? (ez > 0 ? `→ ${Math.abs(ez).toFixed(Math.abs(ez) < 10 ? 1 : 0)} m${this.touch ? '' : '  D'}` : `← ${Math.abs(ez).toFixed(Math.abs(ez) < 10 ? 1 : 0)} m${this.touch ? '' : '  A'}`) : '';
      if (fb) parts.push(fb);
      if (lr) parts.push(lr);
    }
    msg.textContent = parts.join('     ');
    msg.className = inBox ? 'good' : near ? 'warn' : '';
  }
}

function cls(id, c) {
  const el = $(id);
  el.classList.remove('warn', 'bad', 'good');
  if (c) el.classList.add(c);
}
function phaseName(game, v) {
  if (game.phase === 'caught' || game.phase === 'complete') return 'Caught';
  if (game.phase === 'crashed') return 'Lost';
  if (game.phase === 'briefing') return 'Standing by';
  const h = pinHeight(v) - game.tower.top;
  if (v.kind === 'ship' && !v.flipped) return v.flipping ? 'Flip' : (v.heat > 0.15 ? 'Reentry' : 'Belly-flop glide');
  if (v.heat > 0.15) return 'Reentry';
  if (h < 40) return 'Final approach';
  if (v.lit) return 'Landing burn';
  return 'Descent';
}
function statsHtml(r) {
  if (!r) return '';
  return `<div><span class="label">Offset</span><b>${r.offset.toFixed(1)} m</b></div>` +
    `<div><span class="label">Descent</span><b>${r.descent.toFixed(1)} m/s</b></div>` +
    `<div><span class="label">Tilt</span><b>${r.tilt.toFixed(1)}°</b></div>` +
    `<div><span class="label">Fuel left</span><b>${Math.round(r.fuel * 100)}%</b></div>`;
}
