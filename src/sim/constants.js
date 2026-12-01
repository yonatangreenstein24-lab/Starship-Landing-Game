// Shared constants for the flight simulation. Nothing in src/sim touches the DOM
// or Three.js, so the whole mission can be stepped headlessly in tests.
//
// World frame (metres, Y up):
//   - The catch point (centre of the gap between the chopsticks) is at x = 0, z = 0.
//   - The tower column stands behind the gap at negative x.
//   - Vehicles return from the sea at positive x and fly toward the tower (-x).
//   - "Forward" (W) always means toward the tower (-x); "right" (D) means -z.

export const DEG = Math.PI / 180;
export const G = 9.81;
export const SCALE_HEIGHT = 7500; // exponential atmosphere, relative density 1 at sea level
export const SIM_DT = 1 / 120;

export const TOWER = {
  columnX: -18.5,
  columnHalf: 4.5, // square column, 9 m wide
  height: 146,
  faceX: -14, // tower face where the arms pivot
  armPivotZ: 5.8, // arm centreline offset from the gap centre when closed
  armLength: 33,
  armHalfWidth: 1.0,
  armDepth: 4.0,
  armOpenAngle: 24 * DEG,
  armSwingRate: (24 * DEG) / 1.3, // rad/s; full open<->closed in 1.3 s
  // Catch rule. The yellow catch rails drawn on the arms span exactly
  // catchX +/- catchXTol, and these same numbers drive the catch check.
  catchX: 0,
  catchXTol: 4.0,
  catchZTol: 1.6,
  maxDescent: 4.5, // m/s
  maxHoriz: 3.0, // m/s
  maxTilt: 6 * DEG,
  // Height window above the arm tops where the arms start closing.
  captureAbove: 30,
  missBelow: 18, // pins this far below the arm tops without a catch = missed
  mount: { x: 0, z: 0, radius: 10.5, height: 24 },
  pinReach: 1.6, // catch pins stick out this far beyond the hull
};

export const VEHICLES = {
  booster: {
    key: 'booster',
    name: 'Super Heavy',
    height: 71,
    radius: 4.5,
    pinOffset: 65, // catch pins measured from the engine end
    armTop: 105, // arm-top height for this vehicle's catch
    aMax: 24, // m/s^2 thrust acceleration at 100 %
    fuelSeconds: 46, // seconds of propellant at 100 % throttle
    cd: 5.0e-4, // drag coefficient (terminal ~140 m/s at sea level)
    finK: 1.5e-3, // grid-fin lateral authority
    maxTilt: 20 * DEG,
    cmdTilt: 14 * DEG, // tilt commanded by a held key with stability assist
    rateMax: 13 * DEG,
    angAccMax: 26 * DEG,
    dampNatural: 0.5,
    throttleRate: 0.6, // per second while an arrow is held
    start: {
      pos: { x: 3560, y: 11500, z: 140 },
      vel: { x: -205, y: -430, z: -6 },
      throttle: 0,
      fuel: 1,
      missionTime: 5 * 60 + 2,
    },
  },
  ship: {
    key: 'ship',
    name: 'Starship V3',
    height: 52,
    radius: 4.5,
    pinOffset: 41,
    armTop: 90,
    aMax: 19,
    fuelSeconds: 40,
    cd: 4.0e-4, // upright
    cdBelly: 1.75e-3, // belly-first (terminal ~75 m/s at sea level)
    finK: 4e-4, // upright lateral authority
    glideK: 2.4e-3, // belly-flop lift
    maxTilt: 20 * DEG,
    cmdTilt: 14 * DEG,
    glideCmd: 18 * DEG, // pitch/roll range around the belly-flop attitude
    rateMax: 22 * DEG,
    angAccMax: 40 * DEG,
    flipRate: 42 * DEG,
    dampNatural: 0.6,
    throttleRate: 0.65,
    start: {
      pos: { x: 3520, y: 16000, z: -150 },
      vel: { x: -240, y: -360, z: 8 },
      throttle: 0,
      fuel: 1,
      missionTime: 62 * 60 + 10,
    },
  },
};

export const ASSIST_INFO = {
  stability: {
    key: '1',
    label: 'Stability',
    text: 'Holds the vehicle steady and returns it to its neutral attitude when you let go of W/A/S/D.',
  },
  throttle: {
    key: '2',
    label: 'Throttle',
    text: 'Times the landing burn and holds a safe descent speed; holding an arrow key overrides it.',
  },
  approach: {
    key: '3',
    label: 'Approach',
    text: 'Adds gentle steering that walks the vehicle toward the gap between the arms.',
  },
  flip: {
    key: '4',
    label: 'Flip',
    text: 'Flips Starship upright and lights its engines at the right altitude; off means you raise throttle above 25% and hold S yourself.',
  },
};

// Difficulty: how forgiving the catch and the conditions are. It never steers, throttles
// or flips for you (that stays with you and the flight assists). Normal is the original game.
// The catch rails, the 3D catch guide and the HUD box are all drawn from the active rules.
// lateralDamp: near the tower, sideways drift fades out by itself (1/s) so a tap of A/D or
//   W/S moves you and then you stop; it never pushes you toward the gap.
// startOffset: scales how far off the tower's line each vehicle starts (0 = lined up).
// startVelX: scales the starting speed toward the tower so that, untouched, the vehicle
//   arrives and hovers a few tens of metres short of the arms; you fly the last part.
// slowFrom: height of the pins above the arms (m) where slow motion begins.
// softContact: on easier levels, touching the tower or an arm slower than this (m/s) pushes
//   the vehicle back off instead of destroying it. Faster hits still crash.
// speedCap: near the tower, sideways speed above (base + slope * distance to the gap) is
//   braked away at rate k (1/s): you can't arrive too fast to stop, but nothing steers you.
export const DIFFICULTY = {
  beginner: {
    key: 'beginner', label: 'Beginner',
    text: 'Starts on course for the tower, drift stops on its own near the arms, a huge catch window, lots of propellant and slow motion.',
    catchXTol: 9.0, catchZTol: 3.2, maxDescent: 10.0, maxHoriz: 8.0, maxTilt: 15 * DEG,
    fuelScale: 2.5, windScale: 0, slowMo: 0.6, slowFrom: 600, lateralDamp: 0.5, startOffset: 0,
    speedCap: { base: 3, slope: 0.1, k: 2.0 }, softContact: 9,
    startVelX: { booster: 1.08, ship: 1.16 },
  },
  easy: {
    key: 'easy', label: 'Easy',
    text: 'Wide catch window, drift fades near the tower, 60% more propellant, no wind, and slow motion near the tower.',
    catchXTol: 6.0, catchZTol: 2.2, maxDescent: 7.0, maxHoriz: 5.0, maxTilt: 10 * DEG,
    fuelScale: 1.6, windScale: 0, slowMo: 0.6, slowFrom: 550, lateralDamp: 0.35, startOffset: 0.5,
    speedCap: { base: 4, slope: 0.14, k: 1.2 }, softContact: 5,
  },
  relaxed: {
    key: 'relaxed', label: 'Relaxed',
    text: 'A somewhat wider catch window, 30% more propellant, lighter wind, and a little slow motion near the tower.',
    catchXTol: 5.0, catchZTol: 1.9, maxDescent: 6.0, maxHoriz: 4.0, maxTilt: 8 * DEG,
    fuelScale: 1.3, windScale: 0.5, slowMo: 0.8, slowFrom: 450, lateralDamp: 0.12, startOffset: 0.8,
    speedCap: { base: 5, slope: 0.2, k: 0.6 }, softContact: 2.5,
  },
  normal: {
    key: 'normal', label: 'Normal',
    text: 'The full challenge: tight catch window, real-time approach, normal wind and propellant.',
    catchXTol: TOWER.catchXTol, catchZTol: TOWER.catchZTol, maxDescent: TOWER.maxDescent, maxHoriz: TOWER.maxHoriz, maxTilt: TOWER.maxTilt,
    fuelScale: 1, windScale: 1, slowMo: 1, slowFrom: 450, lateralDamp: 0, startOffset: 1,
  },
};
export const DEFAULT_DIFFICULTY = 'normal';
export function catchRules(key) { return DIFFICULTY[key] || DIFFICULTY[DEFAULT_DIFFICULTY]; }

export const DEFAULT_ASSISTS = { stability: true, throttle: true, approach: false, flip: true };

export function airDensity(h) {
  return Math.exp(-Math.max(0, h) / SCALE_HEIGHT);
}

// Time compression keeps the high-altitude part of each descent moving.
export function timeWarpFor(altitude) {
  if (altitude > 6500) return 4;
  if (altitude < 2200) return 1;
  return 1 + (3 * (altitude - 2200)) / (6500 - 2200);
}
