// Mission state machine: intro -> booster flight -> booster caught (checkpoint)
// -> interlude (mission clock advances) -> ship flight -> mission complete.
// Crashes go to 'crashed' with a plain-English outcome; retry() restarts the
// current vehicle just before its reentry and keeps the booster checkpoint.

import { SIM_DT, VEHICLES, DEFAULT_ASSISTS, DEFAULT_DIFFICULTY, DIFFICULTY, catchRules, TOWER, timeWarpFor, DEG } from './constants.js';
import { createVehicle, stepVehicle, pinHeight, pinPoint, bodyAxis, tiltFromVertical } from './vehicle.js';
import { createTower, stepTower, evaluateCatch, checkCollisions } from './tower.js';
import { INTRO_DURATION, introPose } from './intro.js';

export const PHASES = ['intro', 'briefing', 'flight', 'caught', 'interlude', 'crashed', 'complete'];
const INTERLUDE_DURATION = 4.5;

export class Game {
  constructor() {
    this.assists = { ...DEFAULT_ASSISTS };
    this.difficulty = DEFAULT_DIFFICULTY;
    this.paused = false;
    this.restartMission();
  }

  restartMission() {
    this.checkpoint = { boosterCaught: false, booster: null, ship: null };
    this.stage = 'booster';
    this.phase = 'intro';
    this.introT = 0;
    this.vehicle = null;
    this.tower = createTower(VEHICLES.booster.armTop);
    this.missionTime = -5;
    this.outcome = null;
    this.events = [];
    this.attempts = { booster: 0, ship: 0 };
    this.phaseT = 0;
    this._acc = 0;
    this.timeWarp = 1;
    this.flightT = 0;
    this.emit('phase');
  }

  emit(type, data = {}) {
    this.events.push({ type, phase: this.phase, stage: this.stage, ...data });
    if (this.events.length > 64) this.events.shift();
  }

  get intro() {
    return this.phase === 'intro' ? introPose(this.introT) : null;
  }

  skipIntro() {
    if (this.phase === 'intro') this._enterBriefing('booster');
  }

  _enterBriefing(stage) {
    this.stage = stage;
    this.phase = 'briefing';
    this.phaseT = 0;
    this.vehicle = createVehicle(stage);
    // Easier levels start closer to the tower's line (sideways offset only).
    this.vehicle.pos.z *= this.rules.startOffset;
    this.vehicle.vel.z *= this.rules.startOffset;
    if (this.rules.startVelX) this.vehicle.vel.x *= this.rules.startVelX[stage] || 1;
    this.tower = createTower(VEHICLES[stage].armTop);
    this.missionTime = VEHICLES[stage].start.missionTime;
    this.outcome = null;
    this.flightT = 0;
    this._acc = 0;
    this.timeWarp = timeWarpFor(this.vehicle.pos.y);
    this._prevPin = pinHeight(this.vehicle);
    this._fuelWarned = false;
    this.emit('phase');
  }

  startFlight() {
    if (this.phase !== 'briefing') return;
    this.phase = 'flight';
    this.phaseT = 0;
    this.attempts[this.stage]++;
    this.emit('phase');
  }

  retry() {
    if (this.phase !== 'crashed') return;
    this._enterBriefing(this.stage);
  }

  // Advance from a caught booster to the interlude, or from the interlude to Starship.
  continue() {
    if (this.phase === 'caught' && this.stage === 'booster') {
      this.phase = 'interlude';
      this.phaseT = 0;
      this._interludeFrom = this.missionTime;
      this.emit('phase');
    } else if (this.phase === 'interlude') {
      this._enterBriefing('ship');
    }
  }

  /** Catch tolerances and conditions for the current difficulty. */
  get rules() { return catchRules(this.difficulty); }

  setDifficulty(key) {
    if (!(key in DIFFICULTY) || key === this.difficulty) return;
    this.difficulty = key;
    this.emit('difficulty', { key });
  }

  toggleAssist(name) {
    if (name in this.assists) {
      this.assists[name] = !this.assists[name];
      this.emit('assist', { name, on: this.assists[name] });
    }
  }

  /** Advance by dt real seconds with the given control input. */
  step(dt, input = {}) {
    if (this.paused) return;
    dt = Math.min(dt, 0.1);
    this.phaseT += dt;
    switch (this.phase) {
      case 'intro':
        this.introT += dt;
        this.missionTime = this.introT - 5;
        if (this.introT >= INTRO_DURATION) this._enterBriefing('booster');
        return;
      case 'briefing':
        return;
      case 'flight':
        this._stepFlight(dt, input);
        return;
      case 'caught':
      case 'complete':
        this._stepPhysics(dt, null, true);
        if (this.phase === 'caught' && this.phaseT > 5.5) this.continue();
        return;
      case 'interlude': {
        const target = VEHICLES.ship.start.missionTime;
        const k = Math.min(1, this.phaseT / (INTERLUDE_DURATION - 0.8));
        const e = k * k * (3 - 2 * k);
        this.missionTime = this._interludeFrom + (target - this._interludeFrom) * e;
        if (this.phaseT >= INTERLUDE_DURATION) this.continue();
        return;
      }
      case 'crashed':
        this._stepPhysics(dt, null, false);
        return;
    }
  }

  _stepFlight(dt, input) {
    this._stepPhysics(dt, input, false);
  }

  _stepPhysics(dt, input, frozenVehicle) {
    const v = this.vehicle;
    if (!v) return;
    this.timeWarp = this.phase === 'flight' ? timeWarpFor(v.pos.y) * this._slowMo(v) : 1;
    this._acc += dt * this.timeWarp;
    const zero = { pitch: 0, roll: 0, thrUp: false, thrDown: false };
    while (this._acc >= SIM_DT) {
      this._acc -= SIM_DT;
      this.missionTime += SIM_DT;
      if (frozenVehicle || v.caught) {
        stepTower(this.tower, v, SIM_DT);
        this._settleCaught(v);
        continue;
      }
      if (v.destroyed) { stepTower(this.tower, null, SIM_DT); continue; }
      const flying = this.phase === 'flight';
      if (!flying && !v.destroyed) { v.throttle = 0; }
      const t = this.missionTime;
      const lowFactor = Math.min(1, Math.max(0.35, v.pos.y / 3000));
      const rules = this.rules;
      const wind = rules.windScale;
      const env = {
        gustX: wind * (0.22 * lowFactor * Math.sin(t * 0.31 + 1.7) + 0.08 * Math.sin(t * 1.13)),
        gustZ: wind * (0.2 * lowFactor * Math.sin(t * 0.23 + 0.4) + 0.07 * Math.sin(t * 0.97 + 2)),
        torqueX: wind * 0.5 * DEG * Math.sin(t * 0.7 + 0.3),
        torqueZ: wind * 0.5 * DEG * Math.sin(t * 0.53 + 1.1),
        fuelScale: rules.fuelScale,
        lateralDamp: rules.lateralDamp * this._nearTower(v),
        ...this._speedCap(v, rules),
      };
      stepVehicle(v, flying ? input : zero, this.assists, env, SIM_DT);
      if (flying) this.flightT += SIM_DT;
      stepTower(this.tower, v, SIM_DT);
      if (flying && v.outOfFuel && !this._fuelWarned) { this._fuelWarned = true; this.emit('fuel-out'); }
      this._checkOutcome(v);
      if (this.phase !== 'flight' && this.phase !== 'crashed') break;
    }
  }

  _checkOutcome(v) {
    const pin = pinHeight(v);
    const top = this.tower.top;
    const flying = this.phase === 'flight';
    // Catch: pins reach the arm tops.
    if (flying && this._prevPin > top && pin <= top) {
      const res = evaluateCatch(v, this.tower, this.rules);
      if (res && res.ok) { this._caught(v); this._prevPin = pin; return; }
      if (res && !res.ok) { this._crash(res, true); this._prevPin = pin; return; }
    }
    this._prevPin = pin;
    let hit = checkCollisions(v, this.tower);
    if (hit && flying && this._softContact(v, hit)) hit = null;
    if (hit) {
      v.destroyed = true;
      v.lit = false;
      if (flying) this._crash(hit, true);
      else this.emit('impact');
      return;
    }
    if (flying && pin < top - TOWER.missBelow) {
      this._crash(this._missReason(v), false);
    }
  }

  // Easier difficulties slow the clock during the final approach, for more time to react.
  _slowMo(v) {
    const r = this.rules;
    if (r.slowMo >= 1) return 1;
    const pp = pinPoint(v);
    const h = pp.y - this.tower.top;
    const near = Math.min(1, Math.max(0, (r.slowFrom - h) / 200)) * (Math.hypot(pp.x - TOWER.catchX, pp.z) < r.slowFrom + 100 ? 1 : 0);
    return 1 + (r.slowMo - 1) * near;
  }

  // Easier levels: a slow touch of the tower or an arm pushes the vehicle back off.
  _softContact(v, hit) {
    const lim = this.rules.softContact;
    if (!lim || (hit.kind !== 'tower' && hit.kind !== 'arm')) return false;
    const speed = Math.hypot(v.vel.x, v.vel.y, v.vel.z);
    if (speed > lim) return false;
    const n = { x: hit.nx, y: hit.ny, z: hit.nz };
    v.pos.x += n.x * 0.12; v.pos.y += n.y * 0.12; v.pos.z += n.z * 0.12;
    const vn = v.vel.x * n.x + v.vel.y * n.y + v.vel.z * n.z;
    if (vn < 0.6) {
      const dv = 0.6 - vn;
      v.vel.x += n.x * dv; v.vel.y += n.y * dv; v.vel.z += n.z * dv;
    }
    if (!this._bumpT || this.missionTime - this._bumpT > 3) {
      this._bumpT = this.missionTime;
      this.emit('bump', { kind: hit.kind });
    }
    return true;
  }

  // Easier levels: sideways speed limit that shrinks toward the gap (see DIFFICULTY.speedCap).
  _speedCap(v, rules) {
    const c = rules.speedCap;
    if (!c) return {};
    const pp = pinPoint(v);
    const h = pp.y - this.tower.top;
    const d = Math.hypot(pp.x - TOWER.catchX, pp.z);
    if (d > 900 || h > 2500) return {};
    return { hCap: c.base + c.slope * d, hCapK: c.k };
  }

  // 0 far from the tower, 1 in the final approach (used for drift damping on easier levels).
  _nearTower(v) {
    const pp = pinPoint(v);
    const h = pp.y - this.tower.top;
    const horiz = Math.hypot(pp.x - TOWER.catchX, pp.z);
    const a = Math.min(1, Math.max(0, (320 - h) / 150));
    const b = Math.min(1, Math.max(0, (170 - horiz) / 80));
    return a * b;
  }

  _missReason(v) {
    const tipX = TOWER.faceX + TOWER.armLength;
    const pp = pinPoint(v);
    const dz = pp.z, dx = pp.x;
    const dist = Math.hypot(dx - TOWER.catchX, dz);
    if (dist > 150) {
      const dir = dx > 0 && Math.abs(dz) < dx ? 'short of the tower, out toward the sea' : Math.abs(dz) >= Math.abs(dx) ? `to the ${dz > 0 ? 'left' : 'right'} of the tower` : 'past the tower';
      return { reason: `Missed the tower by ${dist.toFixed(0)} m`, detail: `It dropped below arm height ${dir}. Steer earlier: use the alignment display and keep the dot heading for the gap.` };
    }
    if (dx > tipX) return { reason: `Flew past ${(dx - tipX).toFixed(0)} m beyond the arm tips`, detail: 'It never entered the gap between the arms. Press W to move in toward the tower and stop over the yellow catch rails.' };
    const side = dz > 0 ? 'left' : 'right';
    return { reason: `Passed beside the arms on the ${side}`, detail: `It dropped ${Math.abs(dz).toFixed(0)} m off centre, outside the gap. Use ${dz > 0 ? 'D' : 'A'} to slide into the middle before descending.` };
  }

  _caught(v) {
    v.caught = true;
    v.lit = false;
    v.throttle = 0;
    this.tower.status = 'caught';
    this.tower.catchT = 0;
    this._catchFrom = { x: pinPoint(v).x, z: pinPoint(v).z, theta: v.theta, phi: v.phi };
    const pp = pinPoint(v);
    const result = {
      offset: Math.hypot(pp.x - TOWER.catchX, pp.z),
      descent: -v.vel.y,
      horiz: Math.hypot(v.vel.x, v.vel.z),
      tilt: tiltFromVertical(v) / DEG,
      fuel: v.fuel,
      flightTime: this.flightT,
      assists: { ...this.assists },
      difficulty: this.difficulty,
      missionTime: this.missionTime,
    };
    v.vel = { x: 0, y: 0, z: 0 };
    this.checkpoint[this.stage] = result;
    if (this.stage === 'booster') {
      this.checkpoint.boosterCaught = true;
      this.phase = 'caught';
    } else {
      this.phase = 'complete';
    }
    this.phaseT = 0;
    this.emit('caught', { result });
    this.emit('phase');
  }

  // After a catch, arms close and center the vehicle; it settles onto the shock absorbers.
  _settleCaught(v) {
    if (!v.caught || !this._catchFrom) return;
    const k = Math.min(1, this.tower.catchT / 1.2);
    const e = k * k * (3 - 2 * k);
    const f = this._catchFrom;
    // Pin point slides to the centre of the rails while the hull straightens.
    const px = f.x + (TOWER.catchX - f.x) * e;
    const pz = f.z * (1 - e);
    v.theta = f.theta * (1 - e);
    v.phi = f.phi * (1 - e);
    v.thetaRate = v.phiRate = 0;
    const ax = bodyAxis(v);
    const d = v.spec.pinOffset;
    v.pos.x = px - ax.x * d;
    v.pos.z = pz - ax.z * d;
    v.pos.y = this.tower.top - this.tower.dip - ax.y * d;
    v.lit = false;
  }

  _crash(res, destroyed) {
    const v = this.vehicle;
    let { reason, detail } = res;
    if (v.kind === 'ship' && !v.flipped) {
      detail = `Starship was still belly-first. ${detail} To flip: at about 1 km raise throttle above 25% and hold S, or turn on Flip assist (4).`;
    }
    if (v.outOfFuel) detail = `${detail} It had also run out of propellant.`;
    this.outcome = {
      reason,
      detail,
      stage: this.stage,
      altitude: v.pos.y,
      descent: -v.vel.y,
      offset: Math.hypot(pinPoint(v).x - TOWER.catchX, pinPoint(v).z),
    };
    if (destroyed) { v.destroyed = true; v.lit = false; }
    v.throttle = 0;
    this.phase = 'crashed';
    this.phaseT = 0;
    this.tower.status = this.tower.status === 'caught' ? 'caught' : 'missed';
    this.emit('crash', { outcome: this.outcome });
    this.emit('phase');
  }

  // A compact, comparable snapshot of the simulation (used by tests).
  snapshot() {
    const v = this.vehicle;
    return JSON.parse(JSON.stringify({
      phase: this.phase,
      stage: this.stage,
      missionTime: this.missionTime,
      checkpoint: this.checkpoint,
      assists: this.assists,
      difficulty: this.difficulty,
      tower: this.tower,
      vehicle: v && {
        kind: v.kind, pos: v.pos, vel: v.vel, theta: v.theta, phi: v.phi,
        thetaRate: v.thetaRate, phiRate: v.phiRate, throttle: v.throttle, fuel: v.fuel,
        flipped: v.flipped, caught: v.caught, destroyed: v.destroyed,
      },
    }));
  }
}
