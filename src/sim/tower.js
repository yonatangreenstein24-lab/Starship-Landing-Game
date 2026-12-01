// Launch tower, chopstick arms and the catch rule. The renderer draws the arms
// from tower.top / tower.angle / tower.dip, and draws the yellow catch rails
// from the same TOWER.catchX +/- catchXTol span that evaluateCatch() uses.

import { TOWER, DEG } from './constants.js';
import { bodyAxis, pinHeight, pinPoint, tiltFromVertical } from './vehicle.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export function createTower(armTop) {
  return {
    top: armTop, // height of the arm tops (catch-rail surface)
    angle: [TOWER.armOpenAngle, TOWER.armOpenAngle], // [left arm (+z), right arm (-z)], 0 = closed
    dip: 0, // shock-absorber travel after a catch (m)
    status: 'standby', // standby | ready | closing | caught | missed
    catchT: 0,
    capture: false,
  };
}

const SIDES = [1, -1];

// Arm centreline in plan view for side s (+1 = +z arm).
export function armSegment(tower, i) {
  const s = SIDES[i];
  const a = tower.angle[i];
  const px = TOWER.faceX, pz = s * TOWER.armPivotZ;
  return {
    s,
    p0: { x: px, z: pz },
    p1: { x: px + TOWER.armLength * Math.cos(a), z: pz + s * TOWER.armLength * Math.sin(a) },
  };
}

function distToSegment2D(px, pz, a, b) {
  const vx = b.x - a.x, vz = b.z - a.z;
  const t = clamp(((px - a.x) * vx + (pz - a.z) * vz) / (vx * vx + vz * vz), 0, 1);
  return Math.hypot(px - (a.x + vx * t), pz - (a.z + vz * t));
}

// Points along the hull, each standing for a sphere of the hull radius.
export function hullSamples(v) {
  const ax = bodyAxis(v);
  const n = Math.ceil(v.spec.height / 3);
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const d = (v.spec.height * i) / n;
    pts.push({ x: v.pos.x + ax.x * d, y: v.pos.y + ax.y * d, z: v.pos.z + ax.z * d, d });
  }
  return pts;
}

function inCaptureEnvelope(v, tower) {
  const pp = pinPoint(v);
  const h = pp.y - tower.top;
  return (
    h > -2 && h < TOWER.captureAbove &&
    pp.x > TOWER.faceX && pp.x < TOWER.catchX + 14 &&
    Math.abs(pp.z) < 7 && tiltFromVertical(v) < 25 * DEG
  );
}

// Where the hull axis crosses height y (falls back to the pin point).
function axisAtHeight(v, y) {
  const ax = bodyAxis(v);
  if (ax.y < 0.3) return pinPoint(v);
  const d = Math.min(v.spec.height, Math.max(0, (y - v.pos.y) / ax.y));
  return { x: v.pos.x + ax.x * d, z: v.pos.z + ax.z * d };
}

export function stepTower(tower, v, dt) {
  if (tower.status === 'caught') {
    tower.catchT += dt;
    tower.angle[0] = Math.max(0, tower.angle[0] - TOWER.armSwingRate * dt);
    tower.angle[1] = Math.max(0, tower.angle[1] - TOWER.armSwingRate * dt);
    const t = tower.catchT;
    tower.dip = 1.3 * (1 - Math.exp(-2.6 * t) * Math.cos(5.5 * t));
    return;
  }
  if (!v || v.destroyed) {
    for (let i = 0; i < 2; i++) tower.angle[i] = Math.min(TOWER.armOpenAngle, tower.angle[i] + TOWER.armSwingRate * dt);
    return;
  }
  tower.capture = inCaptureEnvelope(v, tower);
  for (let i = 0; i < 2; i++) {
    const s = SIDES[i];
    let target = TOWER.armOpenAngle;
    if (tower.capture) {
      // Close until the arm's inner face sits just clear of the hull.
      // Use the tightest of the hull positions across the arm's depth.
      let need = 0;
      for (const y of [tower.top - TOWER.armDepth, tower.top - TOWER.armDepth / 2, tower.top]) {
        const p = axisAtHeight(v, y);
        const d = Math.max(4, p.x - TOWER.faceX);
        const c = v.spec.radius + TOWER.armHalfWidth + 0.6;
        need = Math.max(need, Math.atan((s * p.z + c - TOWER.armPivotZ) / d));
      }
      target = clamp(need, 0, TOWER.armOpenAngle);
    }
    // Arms swing open twice as fast as they close, to stay clear of a drifting hull.
    const step = TOWER.armSwingRate * dt;
    tower.angle[i] += clamp(target - tower.angle[i], -step, 2 * step);
  }
  const pp = pinPoint(v);
  const horiz = Math.hypot(pp.x - TOWER.catchX, pp.z);
  if (tower.status !== 'missed') {
    if (tower.capture) tower.status = 'closing';
    else if (horiz < 4000 && pinHeight(v) - tower.top < 9000) tower.status = 'ready';
    else tower.status = 'standby';
  }
}

// Is the vehicle's pin line over the arms (pins would touch the arm tops)?
function overArms(v) {
  const pp = pinPoint(v);
  const reachZ = TOWER.armPivotZ + TOWER.armHalfWidth + v.spec.radius + TOWER.pinReach;
  return pp.x > TOWER.faceX && pp.x < TOWER.faceX + TOWER.armLength + v.spec.radius && Math.abs(pp.z) < reachZ;
}

const fmt = (n, d = 1) => Math.abs(n).toFixed(d);

/**
 * Called when the catch pins reach the arm-top height.
 * Returns null when the vehicle is not over the arms (it keeps flying),
 * otherwise { ok, reason, detail }.
 */
export function evaluateCatch(v, tower, rules = TOWER) {
  if (!overArms(v)) return null;
  const pp = pinPoint(v);
  const dx = pp.x - TOWER.catchX;
  const dz = pp.z;
  const tilt = tiltFromVertical(v);
  const descent = -v.vel.y;
  const horiz = Math.hypot(v.vel.x, v.vel.z);
  if (tilt > rules.maxTilt) {
    return { ok: false, reason: `Tilted ${fmt(tilt / DEG, 0)}° at the arms`, detail: `The vehicle must be within ${fmt(rules.maxTilt / DEG, 0)}° of upright so both catch pins land level. Let go of W/A/S/D a few seconds earlier so it can straighten up.` };
  }
  if (Math.abs(dz) > rules.catchZTol) {
    const side = dz > 0 ? 'left' : 'right';
    const key = dz > 0 ? 'D' : 'A';
    return { ok: false, reason: `${fmt(dz)} m ${side} of centre`, detail: `One catch pin missed its arm. Stay within ${rules.catchZTol} m of centre; tap ${key} earlier to drift back into the middle of the gap.` };
  }
  if (dx < -rules.catchXTol) {
    return { ok: false, reason: `${fmt(dx)} m too close to the tower`, detail: `The pins came down behind the yellow catch rails. Use S to ease back out toward the rails.` };
  }
  if (dx > rules.catchXTol) {
    return { ok: false, reason: `${fmt(dx)} m too far out along the arms`, detail: `The pins came down in front of the yellow catch rails. Use W to move in toward the tower before the final drop.` };
  }
  if (descent > rules.maxDescent) {
    return { ok: false, reason: `Came down at ${fmt(descent)} m/s`, detail: `The arms can absorb at most ${rules.maxDescent} m/s. Add throttle (Up Arrow) sooner so you arrive slowly.` };
  }
  if (horiz > rules.maxHoriz) {
    return { ok: false, reason: `Sliding sideways at ${fmt(horiz)} m/s`, detail: `The arms need horizontal motion under ${rules.maxHoriz} m/s. Cancel drift earlier: tilt against it and wait for it to bleed off.` };
  }
  return { ok: true };
}

/** Collision check against tower, arms, launch mount and ground. Returns null or { reason, detail }. */
export function checkCollisions(v, tower) {
  const R = v.spec.radius;
  const pts = hullSamples(v);
  const speed = Math.hypot(v.vel.x, v.vel.y, v.vel.z);
  for (const p of pts) {
    // Tower column
    if (p.y > 0 && p.y < TOWER.height + 4) {
      const dx = Math.max(Math.abs(p.x - TOWER.columnX) - TOWER.columnHalf, 0);
      const dz = Math.max(Math.abs(p.z) - TOWER.columnHalf, 0);
      if (Math.hypot(dx, dz) < R * 0.92) {
        // escape direction: from the nearest point of the column toward the hull
        const cx = Math.max(TOWER.columnX - TOWER.columnHalf, Math.min(TOWER.columnX + TOWER.columnHalf, p.x));
        const cz = Math.max(-TOWER.columnHalf, Math.min(TOWER.columnHalf, p.z));
        let nx = p.x - cx, nz = p.z - cz;
        const nl = Math.hypot(nx, nz) || 1;
        if (Math.hypot(nx, nz) < 1e-6) { nx = 1; nz = 0; }
        return { kind: 'tower', nx: nx / nl, ny: 0, nz: nz / nl, reason: 'Struck the tower', detail: `The hull hit the tower at ${speed.toFixed(0)} m/s. Stay over the yellow catch rails: the alignment display shows the tower at the top.` };
      }
    }
    // Arms (skip once caught: the pins rest on the arms)
    if (tower.status !== 'caught') {
      const dy = Math.max(0, tower.top - TOWER.armDepth - p.y, p.y - tower.top);
      if (dy < R) {
        for (let i = 0; i < 2; i++) {
          const seg = armSegment(tower, i);
          const dh = distToSegment2D(p.x, p.z, seg.p0, seg.p1) - TOWER.armHalfWidth;
          if (Math.hypot(Math.max(0, dh), dy) < R * 0.85) {
            const which = seg.s > 0 ? 'left' : 'right';
            // escape direction: horizontally away from the arm's centreline (up if right on top)
            const vx = seg.p1.x - seg.p0.x, vz = seg.p1.z - seg.p0.z;
            const tt = clamp(((p.x - seg.p0.x) * vx + (p.z - seg.p0.z) * vz) / (vx * vx + vz * vz), 0, 1);
            let nx = p.x - (seg.p0.x + vx * tt), nz = p.z - (seg.p0.z + vz * tt);
            const nl = Math.hypot(nx, nz);
            const ny = nl < 0.5 ? 1 : 0;
            if (nl > 1e-6) { nx /= nl; nz /= nl; } else { nx = 0; nz = 0; }
            return { kind: 'arm', nx, ny, nz, reason: `Hit the ${which} chopstick arm`, detail: `The hull came down on top of the ${which} arm instead of between them. Centre over the gap before descending to arm height.` };
          }
        }
      }
    }
  }
  // Ground and launch mount
  const ax = bodyAxis(v);
  let lowest = Infinity;
  for (const p of pts) lowest = Math.min(lowest, p.y - R * Math.sqrt(Math.max(0, 1 - ax.y * ax.y)));
  const m = TOWER.mount;
  const nearMount = Math.hypot(v.pos.x - m.x, v.pos.z - m.z) < m.radius + R * 0.6;
  if (nearMount && lowest <= m.height) {
    return { reason: 'Came down onto the launch mount', detail: `It passed below the arms and hit the launch mount at ${speed.toFixed(0)} m/s. Slow down sooner so the pins stop on the arm tops.` };
  }
  if (lowest <= 0) {
    const where = Math.hypot(v.pos.x, v.pos.z);
    const water = v.pos.x > 650;
    const surf = water ? 'the sea' : 'the ground';
    if (speed < 6) {
      return { reason: `Touched down on ${surf} ${where.toFixed(0)} m from the tower`, detail: 'This vehicle has no landing legs: it has to be caught by the tower arms.' };
    }
    return { reason: `Hit ${surf} at ${speed.toFixed(0)} m/s`, detail: `It came down ${where.toFixed(0)} m from the tower.` };
  }
  return null;
}
