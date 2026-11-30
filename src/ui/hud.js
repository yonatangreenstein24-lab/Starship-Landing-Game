// HUD and overlays (DOM). Reads game state each frame; never changes flight
// state itself except through the action callbacks it is given.

import { TOWER, VEHICLES, ASSIST_INFO, DEG } from '../sim/constants.js';
import { pinHeight, pinPoint, tiltFromVertical, bodyAxis } from '../sim/vehicle.js';
import { armSegment } from '../sim/tower.js';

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
  ['P / Esc', 'Pause'],
];

export class Hud {
  constructor(actions) {
    this.actions = actions;
    this.toastUntil = 0;
    this.lastPhase = null;
    this.lastStage = null;
    this.alignCanvas = $('align-canvas');
    this.actx = this.alignCanvas.getContext('2d');
    this._buildStatic();
    this._wire();
  }

  _buildStatic() {
    const keyHtml = KEYS.map(([k, t]) => `<kbd>${k}</kbd><span>${t}</span>`).join('');
    $('brief-keys').innerHTML = keyHtml;
    $('pause-keys').innerHTML = keyHtml;
    const side = $('hud-assists');
    side.innerHTML = Object.entries(ASSIST_INFO).map(([name, a]) =>
      `<button class="as clickable" type="button" data-assist="${name}" title="${a.text}"><kbd>${a.key}</kbd>${a.label}<span class="st"></span></button>`).join('');
    for (const id of ['brief-assists', 'pause-assists']) {
      $(id).innerHTML = Object.entries(ASSIST_INFO).map(([name, a]) =>
        `<button class="assist-item" type="button" data-assist="${name}"><kbd>${a.key}</kbd><span class="nm">${a.label} assist<span class="st"></span></span><span class="ex">${a.text}</span></button>`).join('');
    }
    const lim = [
      ['Centre', `±${TOWER.catchZTol} m`],
      ['Along rails', `±${TOWER.catchXTol} m`],
      ['Descent', `< ${TOWER.maxDescent} m/s`],
      ['Tilt', `< ${TOWER.maxTilt / DEG}°`],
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
      this.toast(`${info.label} assist ${ev.on ? 'on' : 'off'}`, info.text);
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
      $('crash-detail').textContent = o.detail;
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
      $('complete-assists').textContent = offAll(b.assists) && offAll(s.assists)
        ? 'Flown with every flight assist off.'
        : `Assists at the catch: booster ${assistsUsed(b.assists)}; ship ${assistsUsed(s.assists)}.`;
    }
  }

  _fillBrief(game) {
    const ship = game.stage === 'ship';
    $('brief-eyebrow').textContent = ship ? 'Vehicle 2 of 2 · booster caught ✓' : 'Vehicle 1 of 2';
    $('brief-title').textContent = ship ? 'Catch Starship V3' : 'Catch Super Heavy';
    $('brief-text').textContent = ship
      ? 'Starship is starting its reentry about 16 km up, belly-first behind its heat shield. Glide with W/A/S/D to line up a little short of the tower (S alone brakes the glide), then flip upright: Flip assist does it for you, or raise throttle above 25% and hold S. Then fly the landing burn into the open arms.'
      : 'Super Heavy has finished its boostback and is falling back toward the launch site from 11 km. Steer with the grid fins, let the landing burn slow you down, and hover into the gap between the chopsticks. The arms close on their own.';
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
    cls('g-desc', close && desc > TOWER.maxDescent ? 'bad' : close && desc > 0 && desc <= TOWER.maxDescent ? 'good' : '');
    cls('g-hs', close && hs > TOWER.maxHoriz ? 'warn' : '');
    cls('g-fuel', v.fuel < 0.15 ? 'bad' : v.fuel < 0.3 ? 'warn' : '');
    cls('g-tilt', close && tiltFromVertical(v) > TOWER.maxTilt ? 'warn' : '');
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
    w.hidden = !(game.phase === 'flight' && game.timeWarp > 1.05);
    w.textContent = `Time ×${game.timeWarp.toFixed(1)}`;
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
    sub.textContent = s; sub.hidden = !s;
    box.hidden = !m && !s;
  }

  _align(game, v) {
    const ctx = this.actx;
    const W = this.alignCanvas.width, H = this.alignCanvas.height;
    const pp = pinPoint(v);
    const ex = pp.x - TOWER.catchX, ez = pp.z;
    const dist = Math.hypot(ex, ez);
    const h = pinHeight(v) - game.tower.top;
    // Prediction: where the pins will be when they reach arm height.
    let px = ex, pz = ez;
    if (-v.vel.y > 0.5 && h > 0) {
      const t = Math.min(8, h / -v.vel.y);
      px = ex + v.vel.x * t; pz = ez + v.vel.z * t;
    }
    const range = Math.max(26, Math.min(2500, Math.max(dist, Math.hypot(px, pz)) * 1.25));
    const niceRange = niceNum(range);
    $('align-range').textContent = niceRange >= 1000 ? `±${(niceRange / 1000).toFixed(1)} km` : `±${niceRange} m`;
    const sc = (W * 0.46) / niceRange;
    // Map world (x, z) to canvas: tower (−x) is up, screen right is −z.
    const cx = W / 2, cy = H / 2;
    const toC = (x, z) => [cx - z * sc, cy + (x - TOWER.catchX) * sc];
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(0, 0, W, H);
    // grid rings
    ctx.strokeStyle = 'rgba(255,255,255,0.08)'; ctx.lineWidth = 2;
    for (const r of [0.25, 0.5, 0.75, 1]) { ctx.beginPath(); ctx.arc(cx, cy, W * 0.46 * r, 0, Math.PI * 2); ctx.stroke(); }
    ctx.beginPath(); ctx.moveTo(cx, 0); ctx.lineTo(cx, H); ctx.moveTo(0, cy); ctx.lineTo(W, cy); ctx.stroke();
    // tower column
    const [tx0, ty0] = toC(TOWER.columnX + TOWER.columnHalf, TOWER.columnHalf);
    const [tx1, ty1] = toC(TOWER.columnX - TOWER.columnHalf, -TOWER.columnHalf);
    ctx.fillStyle = '#5b6670';
    ctx.fillRect(Math.min(tx0, tx1), Math.min(ty0, ty1), Math.max(3, Math.abs(tx1 - tx0)), Math.max(3, Math.abs(ty1 - ty0)));
    // arms
    for (let i = 0; i < 2; i++) {
      const seg = armSegment(game.tower, i);
      const [a0, b0] = toC(seg.p0.x, seg.p0.z), [a1, b1] = toC(seg.p1.x, seg.p1.z);
      ctx.strokeStyle = '#aab4bd'; ctx.lineWidth = Math.max(3, TOWER.armHalfWidth * 2 * sc); ctx.lineCap = 'butt';
      ctx.beginPath(); ctx.moveTo(a0, b0); ctx.lineTo(a1, b1); ctx.stroke();
      // catch rail section on this arm (same span the catch check uses)
      const L = Math.hypot(seg.p1.x - seg.p0.x, seg.p1.z - seg.p0.z);
      const ux = (seg.p1.x - seg.p0.x) / L, uz = (seg.p1.z - seg.p0.z) / L;
      const d0 = (TOWER.catchX - TOWER.catchXTol - TOWER.faceX), d1 = (TOWER.catchX + TOWER.catchXTol - TOWER.faceX);
      const [r0x, r0y] = toC(seg.p0.x + ux * d0, seg.p0.z + uz * d0), [r1x, r1y] = toC(seg.p0.x + ux * d1, seg.p0.z + uz * d1);
      ctx.strokeStyle = '#f2c230'; ctx.lineWidth = Math.max(4, TOWER.armHalfWidth * 2 * sc);
      ctx.beginPath(); ctx.moveTo(r0x, r0y); ctx.lineTo(r1x, r1y); ctx.stroke();
    }
    // catch window
    const [w0x, w0y] = toC(TOWER.catchX - TOWER.catchXTol, TOWER.catchZTol);
    const [w1x, w1y] = toC(TOWER.catchX + TOWER.catchXTol, -TOWER.catchZTol);
    const ok = Math.abs(ex) <= TOWER.catchXTol && Math.abs(ez) <= TOWER.catchZTol;
    ctx.strokeStyle = ok ? '#5fdc8f' : 'rgba(242,194,48,0.9)'; ctx.lineWidth = 2; ctx.setLineDash([6, 4]);
    ctx.strokeRect(Math.min(w0x, w1x), Math.min(w0y, w1y), Math.max(2, Math.abs(w1x - w0x)), Math.max(2, Math.abs(w1y - w0y)));
    ctx.setLineDash([]);
    // predicted point
    const [qx, qy] = toC(TOWER.catchX + px, pz);
    ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(clampC(qx, W), clampC(qy, H), 7, 0, Math.PI * 2); ctx.stroke();
    // vehicle
    const [vx, vy] = toC(pp.x, pp.z);
    const rr = Math.max(6, v.spec.radius * sc);
    ctx.fillStyle = ok ? 'rgba(95,220,143,0.35)' : 'rgba(255,255,255,0.18)';
    ctx.strokeStyle = ok ? '#5fdc8f' : '#ffffff'; ctx.lineWidth = 3;
    const cvx = clampC(vx, W), cvy = clampC(vy, H);
    ctx.beginPath(); ctx.arc(cvx, cvy, rr, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    // velocity vector (2 s ahead)
    const [vvx, vvy] = toC(pp.x + v.vel.x * 2, pp.z + v.vel.z * 2);
    ctx.strokeStyle = '#8fd3ff'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(cvx, cvy); ctx.lineTo(clampC(vvx, W), clampC(vvy, H)); ctx.stroke();
    // labels
    ctx.fillStyle = 'rgba(255,255,255,0.6)'; ctx.font = '600 20px "Barlow Condensed", sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('TOWER ▲', cx, 24);
    ctx.fillText('SEA ▼', cx, H - 10);

    // message
    const msg = $('align-msg');
    const parts = [];
    const ax = Math.abs(ex), az = Math.abs(ez);
    if (dist > 400) {
      parts.push(`${(dist / 1000).toFixed(dist > 1000 ? 1 : 2)} km to the tower`);
    } else {
      if (ex > TOWER.catchXTol) parts.push(`Out ${ax.toFixed(ax < 10 ? 1 : 0)} m · W`);
      else if (ex < -TOWER.catchXTol) parts.push(`Behind ${ax.toFixed(1)} m · S`);
      if (ez > TOWER.catchZTol) parts.push(`Left ${az.toFixed(1)} m · D`);
      else if (ez < -TOWER.catchZTol) parts.push(`Right ${az.toFixed(1)} m · A`);
    }
    msg.textContent = parts.length ? parts.join('  ·  ') : 'Over the catch rails';
    msg.className = parts.length ? (dist < 60 ? 'warn' : '') : 'good';
  }
}

function clampC(v, max) { return Math.max(8, Math.min(max - 8, v)); }
function niceNum(r) {
  const steps = [25, 50, 100, 200, 500, 1000, 2000, 5000];
  for (const s of steps) if (r <= s) return s;
  return 5000;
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
