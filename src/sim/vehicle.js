// Vehicle flight model: simplified game physics tuned for keyboard play.
// The renderer reads pose (pos, theta, phi), control-surface angles (fins/flaps),
// engine state (lit, throttle, gimbal) straight from the object made here.

import { DEG, G, VEHICLES, airDensity, TOWER } from './constants.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const approach = (v, target, maxStep) => v + clamp(target - v, -maxStep, maxStep);

export function createVehicle(kind) {
  const spec = VEHICLES[kind];
  const s = spec.start;
  return {
    kind,
    spec,
    pos: { ...s.pos },
    vel: { ...s.vel },
    // theta: tilt of the nose toward the tower (rad). 0 = upright, +90deg = horizontal, nose at tower.
    // phi: side tilt / bank toward -z (rad), the direction D steers.
    theta: kind === 'ship' ? 90 * DEG : 0,
    phi: 0,
    thetaRate: 0,
    phiRate: 0,
    throttle: s.throttle,
    fuel: s.fuel,
    lit: false,
    throttleAuto: false,
    // Starship belly-flop state
    flipped: kind !== 'ship',
    flipping: false,
    flipHold: 0,
    flipAutoActive: false,
    // Visual control state (renderer reads these)
    fins: [0, 0, 0, 0], // grid fins: +x, -z, -x, +z (rad)
    flaps: { fl: 0, fr: 0, al: 0, ar: 0 }, // Starship flaps, 0 = flat out, + = folded up toward hull
    gimbal: { x: 0, z: 0 },
    // Status
    caught: false,
    destroyed: false,
    outOfFuel: false,
    heat: 0, // 0..1 reentry plasma intensity
    q: 0,
    lastAccel: { x: 0, y: 0, z: 0 },
  };
}

// Unit vector from engines to nose.
export function bodyAxis(v) {
  const st = Math.sin(v.theta), ct = Math.cos(v.theta);
  const sp = Math.sin(v.phi), cp = Math.cos(v.phi);
  return { x: -st, y: ct * cp, z: -ct * sp };
}

// Belly normal (points away from the heat shield, i.e. up while belly-flopping).
export function bellyNormal(v) {
  const st = Math.sin(v.theta), ct = Math.cos(v.theta);
  const sp = Math.sin(v.phi), cp = Math.cos(v.phi);
  return { x: ct, y: st * cp, z: -st * sp };
}

export function pinHeight(v) {
  return v.pos.y + bodyAxis(v).y * v.spec.pinOffset;
}

// Centre of the catch-pin line: the point that must land on the catch rails.
export function pinPoint(v) {
  const a = bodyAxis(v);
  const d = v.spec.pinOffset;
  return { x: v.pos.x + a.x * d, y: v.pos.y + a.y * d, z: v.pos.z + a.z * d };
}

export function tiltFromVertical(v) {
  return Math.acos(clamp(bodyAxis(v).y, -1, 1));
}

// How "belly-flop" the ship currently is (0 upright .. 1 horizontal).
function bellyFactor(v) {
  if (v.kind !== 'ship') return 0;
  return clamp((Math.abs(v.theta) - 30 * DEG) / (40 * DEG), 0, 1);
}

function horizontalError(v) {
  const p = pinPoint(v);
  // Belly-first, aim a little short: the flip carries Starship forward.
  const lead = v.kind === 'ship' && !v.flipped ? 70 : 0;
  const dx = TOWER.catchX + lead - p.x, dz = -p.z;
  return { dx, dz, dist: Math.hypot(dx, dz) };
}

// ---------------------------------------------------------------- assists

// Approach-alignment assist: desired lateral acceleration toward the gap.
function approachDesiredAccel(v) {
  const { dx, dz, dist } = horizontalError(v);
  const h = Math.max(0, pinHeight(v) - v.spec.armTop);
  if (dist < 70) {
    // Close in: walk gently onto the rails.
    const vdx = clamp(dx * 0.3, -4, 4), vdz = clamp(dz * 0.3, -4, 4);
    return { ax: (vdx - v.vel.x) * 1.1, az: (vdz - v.vel.z) * 1.1 };
  }
  const vy = Math.max(6, -v.vel.y);
  const tgo = Math.max(5, h / vy);
  const vmax = clamp(4 + dist * 0.1, 4, 90);
  const scale = Math.min(1, vmax / Math.max(1e-6, dist / (tgo * 0.6)));
  const vdx = (dx / (tgo * 0.6)) * scale;
  const vdz = (dz / (tgo * 0.6)) * scale;
  const k = dist < 300 ? 0.8 : 0.45;
  return { ax: (vdx - v.vel.x) * k, az: (vdz - v.vel.z) * k };
}

// Converts a desired lateral acceleration into theta/phi offsets for the current regime.
function accelToTilt(v, ax, az, aThrust) {
  const spec = v.spec;
  const b = bellyFactor(v);
  if (b > 0.5) {
    const lift = Math.max(1e-3, spec.glideK * v.q);
    const lim = spec.glideCmd;
    return {
      th: clamp(Math.asin(clamp(-ax / lift, -1, 1)), -lim, lim),
      ph: clamp(Math.asin(clamp(-az / lift, -1, 1)), -lim, lim),
    };
  }
  const auth = aThrust > 1 ? aThrust : Math.max(1e-3, spec.finK * v.q * 0.9);
  const lim = spec.cmdTilt;
  return {
    th: clamp(Math.atan(-ax / auth), -lim, lim),
    ph: clamp(Math.atan(-az / auth), -lim, lim),
  };
}

// Throttle assist: follow a braking profile down to the arms, hover above the
// gap until aligned, then settle in slowly.
export function throttleAssistValue(v, aDragY) {
  const spec = v.spec;
  const axis = bodyAxis(v);
  if (axis.y < 0.35) return 0;
  const h = pinHeight(v) - spec.armTop;
  if (h > 3200) return 0; // no engines until the landing burn
  const { dist } = horizontalError(v);
  const aligned = dist < TOWER.catchZTol + 0.6 && Math.hypot(v.vel.x, v.vel.z) < 1.8;
  const hTarget = aligned ? -1 : 16;
  const dh = h - hTarget;
  const aBrake = 0.5 * (spec.aMax - G);
  let vref;
  if (dh > 0) vref = -Math.min(Math.sqrt(2 * aBrake * dh) + 1.6, 2.0 + 0.25 * dh);
  else vref = clamp(-dh * 0.6, -1.6, 3);
  if (aligned && h < 8) vref = Math.max(vref, -2.2);
  const need = (G - aDragY + 1.4 * (vref - v.vel.y)) / (spec.aMax * Math.max(0.3, axis.y));
  // Don't light the engines far above the burn: only when the profile demands it.
  return clamp(need, 0, 1);
}

// ---------------------------------------------------------------- step

/**
 * Advance one vehicle by dt seconds.
 * input: { pitch: -1..1 (W=+1), roll: -1..1 (D=+1), thrUp: bool, thrDown: bool, thrTarget?: 0..1 (touch slider) }
 * assists: { stability, throttle, approach, flip }
 * env: { gustX, gustZ, torqueX, torqueZ, fuelScale, lateralDamp, hCap, hCapK }
 */
export function stepVehicle(v, input, assists, env, dt) {
  if (v.caught || v.destroyed) return;
  const spec = v.spec;
  const ip = clamp(input.pitch || 0, -1, 1);
  const ir = clamp(input.roll || 0, -1, 1);
  const rho = airDensity(v.pos.y);
  const speed = Math.hypot(v.vel.x, v.vel.y, v.vel.z);
  v.q = rho * speed * speed;
  const qNorm = clamp(v.q / 12000, 0, 1);

  // ---- throttle
  const axis0 = bodyAxis(v);
  const cd0 = dragCoeff(v);
  const aDragY = -cd0 * rho * speed * v.vel.y; // positive when falling
  // Touch slider gives a target; it moves the throttle at the same rate as holding an arrow.
  const hasTarget = input.thrTarget !== undefined && input.thrTarget !== null;
  const manualThr = input.thrUp || input.thrDown || hasTarget;
  if (hasTarget && !input.thrUp && !input.thrDown) {
    v.throttle = approach(v.throttle, clamp(input.thrTarget, 0, 1), spec.throttleRate * 1.5 * dt);
    v.throttleAuto = false;
  } else if (manualThr) {
    v.throttle = clamp(v.throttle + (input.thrUp ? 1 : -1) * spec.throttleRate * dt, 0, 1);
    v.throttleAuto = false;
  } else if (assists.throttle && v.flipped && !v.outOfFuel) {
    const target = throttleAssistValue(v, aDragY);
    v.throttle = approach(v.throttle, target, 1.6 * dt);
    v.throttleAuto = true;
  } else {
    v.throttleAuto = false;
  }

  // ---- Starship flip logic
  if (v.kind === 'ship' && !v.flipped) {
    const pinAlt = pinHeight(v) - spec.armTop;
    const autoStart = Math.max(560, -v.vel.y * 8.5);
    if (assists.flip && pinAlt < autoStart) v.flipAutoActive = true;
    // Manual flip: hold S with the engines lit (throttle above 25 %). S alone just brakes the glide.
    if (ip < -0.5 && v.throttle > 0.25 && v.fuel > 0) v.flipHold += dt;
    else v.flipHold = Math.max(0, v.flipHold - dt * 2);
    v.flipping = v.flipAutoActive || v.flipHold > 0.45 || v.theta < 62 * DEG;
    if (v.flipAutoActive && !manualThr) {
      // Light the engines once the nose is well up, so the flip kick stays small.
      const tgt = v.theta > 58 * DEG ? 0 : v.theta > 15 * DEG ? 0.85 : v.throttle;
      v.throttle = approach(v.throttle, tgt, 2.5 * dt);
    }
  }

  const lit0 = v.throttle > 0.02 && v.fuel > 0;
  const aThrust = lit0 ? spec.aMax * v.throttle : 0;

  // ---- attitude control
  let tgtTh, tgtPh;
  let assistTh = 0, assistPh = 0;
  if (assists.approach) {
    const a = approachDesiredAccel(v);
    const t = accelToTilt(v, a.ax, a.az, aThrust);
    assistTh = t.th; assistPh = t.ph;
  }
  const belly = v.kind === 'ship' && !v.flipped;
  // Control authority: aerodynamic surfaces scale with dynamic pressure, engines with throttle.
  let authority;
  if (v.kind === 'booster') authority = clamp(0.4 + 0.6 * Math.max(qNorm * 1.5, lit0 ? 1 : 0), 0, 1);
  else authority = clamp(0.35 + 0.5 * qNorm + (lit0 ? 0.6 * v.throttle + 0.3 : 0), 0, 1);

  let accTh, accPh;
  const rateMax = belly && v.flipping ? spec.flipRate : spec.rateMax;
  const angAcc = spec.angAccMax * authority * (belly && v.flipping ? 1.6 : 1);

  if (belly) {
    const neutral = 90 * DEG;
    if (v.flipping) {
      // While flipping, target upright (slightly past to brake forward motion).
      const holding = ip < -0.5 && (v.throttle > 0.25 || v.theta < 62 * DEG);
      const committed = v.theta < 55 * DEG;
      if (v.flipAutoActive || holding || committed) tgtTh = v.flipAutoActive ? -4 * DEG : 0;
      else tgtTh = neutral;
    } else {
      tgtTh = neutral + ip * spec.glideCmd + assistTh;
    }
    tgtPh = ir * spec.glideCmd + assistPh;
    tgtTh = clamp(tgtTh, -10 * DEG, neutral + spec.glideCmd);
    tgtPh = clamp(tgtPh, -spec.glideCmd, spec.glideCmd);
  } else {
    tgtTh = clamp(ip * spec.cmdTilt + assistTh, -spec.maxTilt, spec.maxTilt);
    tgtPh = clamp(ir * spec.cmdTilt + assistPh, -spec.maxTilt, spec.maxTilt);
  }

  const usePD = assists.stability || (belly && v.flipAutoActive);
  if (usePD) {
    const kp = belly && v.flipping ? 2.4 : 3.0;
    const dRateTh = clamp(kp * (tgtTh - v.theta), -rateMax, rateMax);
    const dRatePh = clamp(kp * (tgtPh - v.phi), -rateMax, rateMax);
    accTh = clamp(6 * (dRateTh - v.thetaRate), -angAcc, angAcc);
    accPh = clamp(6 * (dRatePh - v.phiRate), -angAcc, angAcc);
  } else {
    // Manual: keys apply angular acceleration; natural damping only.
    accTh = ip * angAcc;
    accPh = ir * angAcc;
    if (assists.approach) {
      if (ip === 0) accTh += clamp(2.0 * (assistTh - v.theta) - 2.2 * v.thetaRate, -angAcc * 0.6, angAcc * 0.6);
      if (ir === 0) accPh += clamp(2.0 * (assistPh - v.phi) - 2.2 * v.phiRate, -angAcc * 0.6, angAcc * 0.6);
    }
    accTh -= spec.dampNatural * v.thetaRate;
    accPh -= spec.dampNatural * v.phiRate;
    if (belly) {
      // Aerodynamics weathervane the ship back toward belly-first unless engines push it over.
      const restore = 0.9 * qNorm * (lit0 ? 0.35 : 1);
      accTh += restore * (90 * DEG - v.theta) * (v.theta > 40 * DEG ? 1 : 0);
    }
    accTh += env.torqueX || 0;
    accPh += env.torqueZ || 0;
  }

  v.thetaRate += accTh * dt;
  v.phiRate += accPh * dt;
  const rateCap = rateMax * 1.25;
  v.thetaRate = clamp(v.thetaRate, -rateCap, rateCap);
  v.phiRate = clamp(v.phiRate, -rateCap, rateCap);
  v.theta += v.thetaRate * dt;
  v.phi += v.phiRate * dt;

  // Hard attitude limits (gimbal / structural envelope).
  const thMin = belly ? -15 * DEG : -spec.maxTilt;
  const thMax = belly ? 115 * DEG : (v.kind === 'ship' && v.theta > spec.maxTilt ? 60 * DEG : spec.maxTilt);
  if (v.theta < thMin) { v.theta = thMin; v.thetaRate = Math.max(0, v.thetaRate); }
  if (v.theta > thMax) { v.theta = thMax; v.thetaRate = Math.min(0, v.thetaRate); }
  const phLim = belly ? spec.glideCmd * 1.3 : spec.maxTilt;
  if (v.phi < -phLim) { v.phi = -phLim; v.phiRate = Math.max(0, v.phiRate); }
  if (v.phi > phLim) { v.phi = phLim; v.phiRate = Math.min(0, v.phiRate); }
  // Just after the flip, pull any overshoot back inside the upright envelope.
  if (v.kind === 'ship' && v.flipped && Math.abs(v.theta) > spec.maxTilt) {
    v.thetaRate += -Math.sign(v.theta) * 50 * DEG * dt;
  }

  if (v.kind === 'ship' && !v.flipped && v.theta < 22 * DEG) {
    v.flipped = true;
    v.flipping = false;
    v.flipAutoActive = false;
  }

  // ---- forces
  const axis = bodyAxis(v);
  const lit = v.throttle > 0.02 && v.fuel > 0;
  v.lit = lit;
  const aT = lit ? spec.aMax * v.throttle : 0;
  let ax = axis.x * aT, ay = axis.y * aT - G, az = axis.z * aT;

  const cd = dragCoeff(v);
  ax += -cd * rho * speed * v.vel.x;
  ay += -cd * rho * speed * v.vel.y;
  az += -cd * rho * speed * v.vel.z;

  const b = bellyFactor(v);
  if (b > 0) {
    const n = bellyNormal(v);
    const L = spec.glideK * v.q * b;
    ax += n.x * L;
    az += n.z * L;
  }
  const finScale = spec.finK * v.q * (1 - b);
  ax += axis.x * finScale;
  az += axis.z * finScale;

  ax += env.gustX || 0;
  az += env.gustZ || 0;

  v.lastAccel = { x: ax, y: ay, z: az };
  v.vel.x += ax * dt; v.vel.y += ay * dt; v.vel.z += az * dt;
  // Easier difficulties: sideways drift fades out near the tower (never steers toward the gap).
  if (env.lateralDamp) {
    const k = Math.exp(-env.lateralDamp * dt);
    v.vel.x *= k; v.vel.z *= k;
  }
  // Easier difficulties: sideways speed above the cap is braked away (no steering).
  if (env.hCap !== undefined) {
    const vh = Math.hypot(v.vel.x, v.vel.z);
    if (vh > env.hCap) {
      const target = env.hCap + (vh - env.hCap) * Math.exp(-env.hCapK * dt);
      v.vel.x *= target / vh; v.vel.z *= target / vh;
    }
  }
  v.pos.x += v.vel.x * dt; v.pos.y += v.vel.y * dt; v.pos.z += v.vel.z * dt;

  if (lit) {
    v.fuel = Math.max(0, v.fuel - (v.throttle / (spec.fuelSeconds * (env.fuelScale || 1))) * dt);
    if (v.fuel <= 0) { v.outOfFuel = true; v.lit = false; }
  }

  // ---- visual state for the renderer
  v.heat = clamp((speed - 220) / 200, 0, 1) * clamp(rho * 6, 0, 1);
  const cmdTh = clamp((tgtTh - v.theta) * 3 + accTh * 0.05, -1, 1);
  const cmdPh = clamp((tgtPh - v.phi) * 3 + accPh * 0.05, -1, 1);
  const finMax = 22 * DEG;
  // Grid fins on the booster: pitch pair and yaw pair.
  v.fins[0] = approach(v.fins[0], cmdPh * finMax, 2.5 * dt);
  v.fins[2] = approach(v.fins[2], -cmdPh * finMax, 2.5 * dt);
  v.fins[1] = approach(v.fins[1], cmdTh * finMax, 2.5 * dt);
  v.fins[3] = approach(v.fins[3], -cmdTh * finMax, 2.5 * dt);
  if (v.kind === 'ship') {
    // Flaps: more fold = less area. Pitch moves fore/aft balance; roll moves left/right.
    const base = belly ? 0.35 : 1.25; // folded toward the hull once upright
    const p = belly ? cmdTh * 0.35 : 0;
    const r = belly ? cmdPh * 0.35 : 0;
    const f = 2.4 * dt;
    v.flaps.fl = approach(v.flaps.fl, base - p + r, f);
    v.flaps.fr = approach(v.flaps.fr, base - p - r, f);
    v.flaps.al = approach(v.flaps.al, base + p + r, f);
    v.flaps.ar = approach(v.flaps.ar, base + p - r, f);
  }
  v.gimbal.x = approach(v.gimbal.x, lit ? cmdTh * 12 * DEG : 0, 2 * dt);
  v.gimbal.z = approach(v.gimbal.z, lit ? cmdPh * 12 * DEG : 0, 2 * dt);
}

export function dragCoeff(v) {
  if (v.kind !== 'ship') return v.spec.cd;
  const s = Math.abs(Math.sin(v.theta));
  return v.spec.cd + (v.spec.cdBelly - v.spec.cd) * s * s;
}
