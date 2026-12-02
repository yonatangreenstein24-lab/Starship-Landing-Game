// Headless simulation tests: node --test test/sim.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/sim/mission.js';
import { INTRO_DURATION } from '../src/sim/intro.js';
import { TOWER, VEHICLES, DEG, DIFFICULTY, catchRules } from '../src/sim/constants.js';
import { createVehicle, pinPoint } from '../src/sim/vehicle.js';
import { createTower, evaluateCatch } from '../src/sim/tower.js';
import { flyStage, keysToInput } from './pilot.mjs';

const ALL_OFF = { stability: false, throttle: false, approach: false, flip: false };
const ALL_ON = { stability: true, throttle: true, approach: true, flip: true };
const DEFAULT = { stability: true, throttle: true, approach: false, flip: true };

function atStage(stage, assists = DEFAULT, difficulty = 'normal') {
  const g = new Game();
  g.assists = { ...assists };
  g.setDifficulty(difficulty);
  g.skipIntro();
  if (stage === 'ship') g._enterBriefing('ship');
  g.startFlight();
  return g;
}

function flyNoInput(g, maxSeconds = 400) {
  let t = 0;
  while (g.phase === 'flight' && t < maxSeconds) { g.step(1 / 60, {}); t += 1 / 60; }
}

test('skipping the intro and watching it end at the same starting point', () => {
  const skipped = new Game();
  skipped.step(1.3, {});
  skipped.skipIntro();
  const watched = new Game();
  let t = 0;
  while (watched.phase === 'intro') { watched.step(1 / 60, { pitch: 1, thrUp: true }); t += 1 / 60; }
  assert.ok(t >= INTRO_DURATION - 0.05, 'intro ran its full length');
  assert.equal(skipped.phase, 'briefing');
  assert.deepEqual(watched.snapshot(), skipped.snapshot());
});

for (const [name, assists] of [['default assists', DEFAULT], ['all assists off', ALL_OFF], ['stability only', { ...ALL_OFF, stability: true }]]) {
  for (const stage of ['booster', 'ship']) {
    test(`keyboard pilot catches ${stage} with ${name}`, () => {
      const g = atStage(stage, assists);
      const r = flyStage(g);
      assert.equal(r.outcome, null, r.outcome && `${r.outcome.reason}: ${r.outcome.detail}`);
      assert.equal(r.phase, stage === 'booster' ? 'caught' : 'complete');
      assert.ok(r.result.fuel > 0.1, 'caught with fuel to spare');
    });
  }
}

for (const stage of ['booster', 'ship']) {
  test(`all assists on brings ${stage} into the arms with no input`, () => {
    const g = atStage(stage, ALL_ON);
    flyNoInput(g);
    assert.equal(g.outcome, null, g.outcome && g.outcome.reason);
    assert.ok(g.vehicle.caught);
  });
}

test('default assists with no steering misses and explains why', () => {
  const g = atStage('booster');
  flyNoInput(g);
  assert.equal(g.phase, 'crashed');
  assert.match(g.outcome.reason, /Missed|beside|past|tower|arm/i);
  assert.ok(g.outcome.detail.length > 20);
});

test('no throttle with throttle assist off ends in a hard impact', () => {
  const g = atStage('booster', { ...DEFAULT, throttle: false });
  flyNoInput(g);
  assert.equal(g.phase, 'crashed');
  assert.ok(g.vehicle.destroyed || /Missed/.test(g.outcome.reason));
});

test('steering into the tower is a tower strike', () => {
  const g = atStage('booster');
  flyStage(g, { aimOffset: { x: -13, z: 0 } });
  assert.equal(g.phase, 'crashed');
  assert.match(g.outcome.reason, /tower/i);
});

test('descending beside the gap hits an arm or passes it', () => {
  const g = atStage('booster');
  flyStage(g, { aimOffset: { x: 0, z: 6.5 } });
  assert.equal(g.phase, 'crashed');
  assert.match(g.outcome.reason, /arm|left|right|centre/i);
});

test('flying past the arm tips is a flyby, not a catch', () => {
  const g = atStage('booster');
  flyStage(g, { aimOffset: { x: 40, z: 0 } });
  assert.equal(g.phase, 'crashed');
  assert.match(g.outcome.reason, /beyond the arm tips|too far out|Missed/i);
});

test('catch check boundaries match the drawn catch rails', () => {
  const tower = createTower(VEHICLES.booster.armTop);
  tower.angle = [0, 0];
  const v = createVehicle('booster');
  const place = (x, z) => {
    v.theta = 0; v.phi = 0;
    v.pos = { x, y: tower.top - v.spec.pinOffset, z };
    v.vel = { x: 0, y: -2, z: 0 };
  };
  place(TOWER.catchX + TOWER.catchXTol - 0.05, 0);
  assert.equal(evaluateCatch(v, tower).ok, true);
  place(TOWER.catchX + TOWER.catchXTol + 0.05, 0);
  assert.equal(evaluateCatch(v, tower).ok, false);
  place(TOWER.catchX - TOWER.catchXTol + 0.05, 0);
  assert.equal(evaluateCatch(v, tower).ok, true);
  place(TOWER.catchX - TOWER.catchXTol - 0.05, 0);
  assert.equal(evaluateCatch(v, tower).ok, false);
  place(0, TOWER.catchZTol - 0.05);
  assert.equal(evaluateCatch(v, tower).ok, true);
  place(0, -(TOWER.catchZTol + 0.05));
  assert.match(evaluateCatch(v, tower).reason, /right of centre/);
  place(0, 0); v.vel.y = -(TOWER.maxDescent + 0.5);
  assert.match(evaluateCatch(v, tower).reason, /Came down at/);
  place(0, 0); v.theta = TOWER.maxTilt + 1 * DEG;
  v.pos.x -= Math.sin(v.theta) * -v.spec.pinOffset; // keep the pins centred
  assert.match(evaluateCatch(v, tower).reason, /Tilted/);
});

test('booster checkpoint survives a Starship crash; retry restarts Starship before reentry', () => {
  const g = atStage('booster');
  flyStage(g);
  assert.equal(g.phase, 'caught');
  assert.equal(g.checkpoint.boosterCaught, true);
  g.continue();
  assert.equal(g.phase, 'interlude');
  for (let i = 0; i < 400 && g.phase === 'interlude'; i++) g.step(1 / 30, {});
  assert.equal(g.phase, 'briefing');
  assert.equal(g.stage, 'ship');
  assert.equal(g.tower.status, 'standby');
  assert.deepEqual(g.tower.angle, [TOWER.armOpenAngle, TOWER.armOpenAngle], 'tower is clear with arms open');
  const fresh = g.snapshot();
  g.startFlight();
  // Crash on purpose: cut the throttle assist and never throttle up.
  g.assists.throttle = false; g.assists.flip = false;
  flyNoInput(g);
  assert.equal(g.phase, 'crashed');
  assert.equal(g.outcome.stage, 'ship');
  assert.equal(g.checkpoint.boosterCaught, true, 'booster credit kept');
  g.retry();
  assert.equal(g.phase, 'briefing');
  assert.equal(g.stage, 'ship');
  const again = g.snapshot();
  assert.deepEqual(again.vehicle, fresh.vehicle, 'retry starts from the same pre-reentry state');
  assert.equal(again.missionTime, fresh.missionTime);
  g.assists = { ...DEFAULT };
  g.startFlight();
  const r = flyStage(g);
  assert.equal(r.phase, 'complete');
  g.restartMission();
  assert.equal(g.phase, 'intro');
  assert.equal(g.checkpoint.boosterCaught, false);
});

test('steering and throttle respond at the same time', () => {
  const g = atStage('booster', { ...DEFAULT, throttle: false });
  const t0 = g.vehicle.throttle;
  for (let i = 0; i < 60; i++) g.step(1 / 60, keysToInput({ w: true, d: true, up: true }));
  const v = g.vehicle;
  assert.ok(v.theta > 3 * DEG, `tilted toward tower (${(v.theta / DEG).toFixed(1)}°)`);
  assert.ok(v.phi > 3 * DEG, 'tilted right');
  assert.ok(v.throttle > t0 + 0.4, 'throttle rose while steering');
  const thr = v.throttle;
  for (let i = 0; i < 30; i++) g.step(1 / 60, keysToInput({ s: true }));
  assert.ok(Math.abs(v.throttle - thr) < 1e-9, 'throttle holds when the arrow is released');
});

test('holding S belly-first with engines off brakes the glide without flipping', () => {
  const g = atStage('ship', { ...DEFAULT, flip: false, throttle: false });
  for (let i = 0; i < 60 * 6; i++) g.step(1 / 60, keysToInput({ s: true }));
  const v = g.vehicle;
  assert.equal(v.flipped, false);
  assert.equal(v.flipping, false);
  assert.ok(v.theta > 60 * DEG && v.theta < 80 * DEG, `nose raised for braking (${(v.theta / DEG).toFixed(0)}°)`);
  for (let i = 0; i < 60 * 3; i++) g.step(1 / 60, keysToInput({ s: true, up: true }));
  for (let i = 0; i < 60 * 4 && !v.flipped; i++) g.step(1 / 60, keysToInput({ s: true }));
  assert.equal(v.flipped, true, 'S with throttle above 25% flips upright');
});

test('simulation is deterministic for the same inputs', () => {
  const a = atStage('ship'); const b = atStage('ship');
  flyStage(a); flyStage(b);
  assert.deepEqual(a.snapshot(), b.snapshot());
});

test('reentry starts high and keeps the high-altitude part short', () => {
  for (const stage of ['booster', 'ship']) {
    const g = atStage(stage, ALL_ON);
    let real = 0;
    while (g.phase === 'flight' && g.vehicle.pos.y > 2500) { g.step(1 / 60, {}); real += 1 / 60; }
    assert.ok(VEHICLES[stage].start.pos.y > 10000);
    assert.ok(real < 40, `${stage}: ${real.toFixed(0)} s real time above 2.5 km`);
  }
});

// ---------------------------------------------------------------- difficulty

test('Normal difficulty uses exactly the original catch rules', () => {
  const r = catchRules('normal');
  for (const k of ['catchXTol', 'catchZTol', 'maxDescent', 'maxHoriz', 'maxTilt']) assert.equal(r[k], TOWER[k], k);
  assert.equal(new Game().difficulty, 'normal');
});

test('Easy accepts a firmer, wider catch that Normal rejects', () => {
  const tower = createTower(VEHICLES.booster.armTop);
  tower.angle = [0, 0];
  const v = createVehicle('booster');
  v.theta = 0; v.phi = 0;
  v.pos = { x: 4.8, y: tower.top - VEHICLES.booster.pinOffset, z: 1.9 };
  v.vel = { x: 0, y: -6.5, z: 0 };
  assert.equal(evaluateCatch(v, tower, catchRules('normal')).ok, false);
  assert.equal(evaluateCatch(v, tower, catchRules('easy')).ok, true);
  v.vel.y = -7.5;
  assert.equal(evaluateCatch(v, tower, catchRules('easy')).ok, false, 'Easy still has a descent limit');
});

test('easier levels never fly for you: no input with all assists off still crashes', () => {
  for (const d of ['beginner', 'easy']) for (const stage of ['booster', 'ship']) {
    const g = atStage(stage, ALL_OFF, d);
    flyNoInput(g);
    assert.equal(g.phase, 'crashed', `${d} ${stage}: ${JSON.stringify(g.outcome)}`);
  }
});

test('Beginner starts lined up and drift fades near the tower without steering', () => {
  const g = atStage('booster', DEFAULT, 'beginner');
  assert.equal(Math.abs(g.vehicle.pos.z), 0, 'starts on the tower line');
  assert.equal(Math.abs(g.vehicle.vel.z), 0);
  // Put it near the tower drifting sideways with no input: the drift fades, it isn't pulled to centre.
  const v = g.vehicle;
  v.pos = { x: 20, y: 200, z: 12 }; v.vel = { x: 0, y: -6, z: 3 };
  for (let i = 0; i < 60 * 6; i++) g.step(1 / 60, {});
  assert.ok(Math.abs(v.vel.z) < 1.2, `sideways drift faded (${v.vel.z.toFixed(2)} m/s)`);
  assert.ok(v.pos.z > 12, 'it kept the offset it drifted to (no pull toward the gap)');
});

test('Easy gives more propellant, calm air and slow motion near the tower', () => {
  const easy = atStage('booster', DEFAULT, 'easy');
  const normal = atStage('booster', DEFAULT, 'normal');
  for (const g of [easy, normal]) g.vehicle.throttle = 1;
  for (let i = 0; i < 60 * 5; i++) { easy.step(1 / 60, { thrUp: true }); normal.step(1 / 60, { thrUp: true }); }
  assert.ok(easy.vehicle.fuel > normal.vehicle.fuel, 'burns propellant more slowly');
  const g = atStage('booster', DEFAULT, 'easy');
  let slow = false;
  while (g.phase === 'flight') { g.step(1 / 60, {}); if (g.timeWarp < 0.7) { slow = true; break; } }
  assert.ok(slow, 'clock slows during the final approach');
});

test('both catches can be flown on every difficulty', () => {
  for (const d of Object.keys(DIFFICULTY)) {
    const g = atStage('booster', DEFAULT, d);
    flyStage(g);
    assert.equal(g.phase, 'caught', `${d} booster: ${JSON.stringify(g.outcome)}`);
    g.continue(); g.continue(); g.startFlight();
    flyStage(g);
    assert.equal(g.phase, 'complete', `${d} ship: ${JSON.stringify(g.outcome)}`);
    assert.equal(g.checkpoint.ship.difficulty, d);
  }
});

test('Beginner, untouched, arrives near the tower and waits: you still have to line up', () => {
  for (const stage of ['booster', 'ship']) {
    const g = atStage(stage, DEFAULT, 'beginner');
    let t = 0;
    while (g.phase === 'flight' && t < 150) { g.step(1 / 60, {}); t += 1 / 60; }
    assert.equal(g.phase, 'flight', `${stage} is still flying (not caught for you)`);
    const pp = pinPoint(g.vehicle);
    assert.ok(pp.x > 15 && pp.x < 80, `${stage} waits ${pp.x.toFixed(0)} m out, short of the catch window`);
  }
});

test('easier levels survive a slow bump into the tower; Normal does not', () => {
  for (const [d, survives] of [['beginner', true], ['normal', false]]) {
    const g = atStage('booster', DEFAULT, d);
    const v = g.vehicle;
    // hovering just in front of the tower face, drifting into it at 1.5 m/s
    v.pos = { x: TOWER.faceX + v.spec.radius * 0.95 + 0.4, y: 60, z: 0 };
    v.vel = { x: -1.5, y: 0, z: 0 };
    v.throttle = 0.42;
    for (let i = 0; i < 60 * 3 && g.phase === 'flight'; i++) g.step(1 / 60, {});
    if (survives) {
      assert.equal(g.phase, 'flight', `${d}: ${JSON.stringify(g.outcome)}`);
      assert.ok(g.events.some((e) => e.type === 'bump'), 'a bump is reported');
    } else {
      assert.equal(g.phase, 'crashed');
      assert.match(g.outcome.reason, /tower/);
    }
  }
});
