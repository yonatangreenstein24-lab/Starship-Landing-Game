// A keyboard autopilot used by the tests. It only produces the six player keys
// (W/A/S/D, Up/Down arrows), so a successful flight proves the catch is
// achievable with the same inputs a person has.

import { DEG, G, TOWER, airDensity } from '../src/sim/constants.js';
import { pinHeight, pinPoint, bodyAxis, throttleAssistValue, dragCoeff } from '../src/sim/vehicle.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export function createPilot({ aimOffset = { x: 0, z: 0 } } = {}) {
  let t = 0;
  return function pilot(game, dt) {
    t += dt;
    const keys = { w: false, s: false, a: false, d: false, up: false, down: false };
    const v = game.vehicle;
    if (!v || game.phase !== 'flight') return keys;
    const spec = v.spec;
    const as = game.assists;
    const belly = v.kind === 'ship' && !v.flipped;
    const h = pinHeight(v) - spec.armTop;
    // Before the flip, aim a little short of the tower: the flip carries the ship forward.
    const tx = TOWER.catchX + aimOffset.x + (belly ? 70 : 0), tz = aimOffset.z;
    const pp = pinPoint(v);
    const ex = tx - pp.x, ez = tz - pp.z;
    const dist = Math.hypot(ex, ez);

    // ---- flip (only when flip assist is off)
    let flipNow = false;
    if (belly && !as.flip) {
      const start = Math.max(560, -v.vel.y * 8.5);
      if (h < start || v.theta < 70 * DEG) flipNow = true;
    }

    // ---- desired lateral acceleration
    const vy = Math.max(6, -v.vel.y);
    const tgo = Math.max(4, h / vy);
    let vdx, vdz;
    if (dist < 60) {
      const k = 0.3;
      vdx = clamp(ex * k, -4, 4); vdz = clamp(ez * k, -4, 4);
    } else {
      const vmax = clamp(4 + dist * 0.1, 4, 80);
      const s = Math.min(1, vmax / Math.max(1e-6, dist / (tgo * 0.6)));
      vdx = (ex / (tgo * 0.6)) * s; vdz = (ez / (tgo * 0.6)) * s;
    }
    const kv = dist < 60 ? 1.2 : dist < 300 ? 0.8 : 0.4;
    const ax = (vdx - v.vel.x) * kv, az = (vdz - v.vel.z) * kv;

    // ---- desired attitude
    let desTh, desPh;
    const aThrust = v.lit ? spec.aMax * v.throttle : 0;
    if (belly) {
      const lift = Math.max(1e-3, spec.glideK * v.q);
      desTh = 90 * DEG + clamp(Math.asin(clamp(-ax / lift, -1, 1)), -spec.glideCmd, spec.glideCmd);
      desPh = clamp(Math.asin(clamp(-az / lift, -1, 1)), -spec.glideCmd, spec.glideCmd);
    } else {
      const auth = aThrust > 1 ? aThrust : Math.max(1e-3, spec.finK * v.q * 0.9);
      const lim = h < 12 ? 3 * DEG : spec.cmdTilt;
      desTh = clamp(Math.atan(-ax / auth), -lim, lim);
      desPh = clamp(Math.atan(-az / auth), -lim, lim);
    }

    // ---- attitude keys
    const angAcc = spec.angAccMax * 0.75;
    const axisKey = (des, ang, rate, neutral, cmd) => {
      if (as.stability) {
        // Keys command a fixed tilt; pulse-width modulate for in-between values.
        const frac = clamp((des - neutral) / cmd, -1, 1);
        const period = 0.25;
        const phase = (t % period) / period;
        if (Math.abs(frac) < 0.03) return 0;
        return phase < Math.abs(frac) ? Math.sign(frac) : 0;
      }
      const err = des - ang;
      const stop = (rate * Math.abs(rate)) / (2 * angAcc);
      const db = 0.4 * DEG;
      if (err - stop > db) return 1;
      if (err - stop < -db) return -1;
      return 0;
    };
    let pitch = axisKey(desTh, v.theta, v.thetaRate, belly ? 90 * DEG : 0, belly ? spec.glideCmd : spec.cmdTilt);
    const roll = axisKey(desPh, v.phi, v.phiRate, 0, belly ? spec.glideCmd : spec.cmdTilt);
    // Manual flip: light the engines first, then hold S.
    if (flipNow) pitch = v.throttle > 0.3 || v.theta < 62 * DEG ? -1 : 0;

    // ---- throttle keys (only when throttle assist is off, or during a manual flip)
    let thrDes = null;
    if (flipNow) thrDes = 0.85;
    else if (!as.throttle && v.flipped) {
      const rho = airDensity(v.pos.y);
      const speed = Math.hypot(v.vel.x, v.vel.y, v.vel.z);
      const aDragY = -dragCoeff(v) * rho * speed * v.vel.y;
      thrDes = throttleAssistValue(v, aDragY);
    }
    let up = false, down = false;
    if (thrDes !== null) {
      if (v.throttle < thrDes - 0.015) up = true;
      else if (v.throttle > thrDes + 0.015) down = true;
    }
    keys.w = pitch > 0; keys.s = pitch < 0;
    keys.d = roll > 0; keys.a = roll < 0;
    keys.up = up; keys.down = down;
    return keys;
  };
}

export function keysToInput(k) {
  return {
    pitch: (k.w ? 1 : 0) - (k.s ? 1 : 0),
    roll: (k.d ? 1 : 0) - (k.a ? 1 : 0),
    thrUp: !!k.up,
    thrDown: !!k.down,
  };
}

/** Fly the current stage with the pilot until the flight phase ends. */
export function flyStage(game, opts = {}) {
  const pilot = createPilot(opts);
  const dt = opts.dt || 1 / 60;
  let guard = 0;
  let maxDt = 0;
  while (game.phase === 'flight' && guard++ < 60 * 400) {
    const keys = pilot(game, dt);
    game.step(dt, keysToInput(keys));
  }
  return { phase: game.phase, outcome: game.outcome, result: game.checkpoint[game.stage] };
}
