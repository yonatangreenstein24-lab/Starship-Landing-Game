// Launch and hot-staging cinematic. Purely a function of time: the game state
// only stores introT, and whether the intro is watched to the end or skipped,
// the mission enters the same booster briefing via Game._enterBriefing().

import { DEG, TOWER } from './constants.js';

export const INTRO_DURATION = 26;
const LIFTOFF = 5;
const STAGING = 16.5;

const smooth = (a, b, t) => {
  const x = Math.min(1, Math.max(0, (t - a) / (b - a)));
  return x * x * (3 - 2 * x);
};

const BOOSTER_H = 71;
const SHIP_BASE_ON_STACK = TOWER.mount.height + BOOSTER_H + 1.5; // hot-stage ring

function ascent(tt) {
  // tt: seconds since liftoff, cinematic time compression baked in.
  const y = TOWER.mount.height + 3.2 * tt * tt + 0.9 * tt * tt * tt;
  const x = 0.35 * tt * tt * tt * smooth(2, 9, tt);
  const pitch = -smooth(3, 11, tt) * 38 * DEG; // tilting downrange (toward +x)
  return { x, y, pitch };
}

export function introPose(t) {
  const out = {
    t,
    caption: '',
    clock: t - LIFTOFF, // seconds relative to liftoff
    booster: { pos: { x: 0, y: TOWER.mount.height, z: 0 }, theta: 0, phi: 0, lit: false, throttle: 0, fins: [0, 0, 0, 0] },
    ship: { pos: { x: 0, y: SHIP_BASE_ON_STACK, z: 0 }, theta: 0, phi: 0, lit: false, throttle: 0, flaps: { fl: 1.2, fr: 1.2, al: 1.2, ar: 1.2 } },
    stacked: true,
    flash: 0,
    smoke: 0,
    camera: null,
  };
  const tt = t - LIFTOFF;

  if (t < LIFTOFF) {
    const n = Math.ceil(LIFTOFF - t);
    out.caption = t < 1.6 ? 'Starbase, Texas' : `T−${n}`;
    if (t > 2.4) {
      out.booster.lit = true;
      out.booster.throttle = smooth(2.4, 4.6, t) * 0.9;
      out.smoke = smooth(2.6, 4.8, t);
    }
    const k = smooth(0, LIFTOFF, t);
    out.camera = {
      pos: { x: 260 - 40 * k, y: 18 + 6 * k, z: 210 - 30 * k },
      target: { x: -6, y: 70 + 10 * k, z: 0 },
      fov: 38 - 6 * k,
    };
    return out;
  }

  // Ascent of the full stack (or booster alone after staging).
  const a = ascent(Math.min(tt, STAGING - LIFTOFF));
  out.booster.lit = true;
  out.booster.throttle = 1;
  out.smoke = Math.max(0, 1 - tt / 8);
  out.booster.pos = { x: a.x, y: a.y, z: 0 };
  out.booster.theta = a.pitch;
  const ax = { x: -Math.sin(a.pitch), y: Math.cos(a.pitch) };
  out.ship.pos = { x: a.x + ax.x * (BOOSTER_H + 1.5), y: a.y + ax.y * (BOOSTER_H + 1.5), z: 0 };
  out.ship.theta = a.pitch;
  out.caption = tt < 4 ? 'Liftoff' : tt < 8 ? 'Max Q' : 'Ascent';

  if (tt < 6) {
    out.camera = {
      pos: { x: 230, y: 20, z: 190 },
      target: { x: a.x, y: a.y + 50, z: 0 },
      fov: Math.max(9, 34 - tt * 4.5),
    };
  } else if (t < STAGING) {
    const ctr = { x: a.x + ax.x * 60, y: a.y + ax.y * 60, z: 0 };
    out.camera = {
      pos: { x: ctr.x + 120, y: ctr.y - 70, z: 240 },
      target: ctr,
      fov: 30,
    };
  }

  if (t >= STAGING) {
    out.stacked = false;
    const s = t - STAGING;
    // Hot staging: ship lights while still attached, then pulls away.
    out.flash = Math.max(0, 1 - s / 1.4);
    out.caption = s < 3 ? 'Hot staging' : 'Boostback: Super Heavy turns for home';
    const sep = 0.5 * 14 * s * s + 30 * s;
    const sp = a.pitch - smooth(0, 6, s) * 8 * DEG;
    out.ship.lit = true;
    out.ship.throttle = 1;
    out.ship.theta = sp;
    out.ship.pos = {
      x: a.x + ax.x * (BOOSTER_H + 1.5 + sep),
      y: a.y + ax.y * (BOOSTER_H + 1.5 + sep),
      z: 0,
    };
    // Booster coasts, engines throttle down, then flips toward home and relights.
    const drift = 30 * s;
    out.booster.pos = { x: a.x + ax.x * drift * 0.6, y: a.y + ax.y * drift - 2 * s * s, z: 0 };
    out.booster.throttle = s < 0.6 ? 0.4 : 0;
    out.booster.lit = s < 0.6;
    const flip = smooth(2.0, 7.5, s);
    out.booster.theta = a.pitch + flip * 140 * DEG; // swing its top back toward the launch site
    out.booster.fins = [0.3 * flip, -0.3 * flip, -0.3 * flip, 0.3 * flip];
    if (s > 7.2) { out.booster.lit = true; out.booster.throttle = 0.7; }
    const mid = {
      x: (out.booster.pos.x + out.ship.pos.x) / 2,
      y: (out.booster.pos.y + out.ship.pos.y) / 2,
      z: 0,
    };
    const look = s < 4 ? mid : { x: out.booster.pos.x, y: out.booster.pos.y + 30, z: 0 };
    out.camera = {
      pos: { x: look.x - 60 + s * 6, y: look.y + 20, z: 210 + s * 8 },
      target: look,
      fov: s < 4 ? 34 + s * 3 : 40,
    };
  }
  return out;
}
