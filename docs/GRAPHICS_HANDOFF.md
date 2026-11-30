# Graphics handoff

The renderer only reads game state; flight, catch and mission logic live in `src/sim/` and never import Three.js.

## Entry point

- `src/render/renderer.js` → `GameRenderer.render(game, view, dt)` is called once per frame from `src/main.js`.
  - `game` is the `Game` instance (`src/sim/mission.js`).
  - `view.camera` is `'follow'` or `'tower'` (toggled with C in `main.js`; camera choice never touches flight state).
- Scene construction: `environment.js` (sky, sun, coast, ocean, clouds, IBL), `site.js` (tower, chopsticks, launch mount, pad), `vehicles.js` (Super Heavy and Starship V3 models), `effects.js` (plumes, glow, particles), `textures.js` (procedural canvas textures), `post.js` (bloom / webcast grade).

## Where the state comes from

| What is drawn | Read from | Defined in |
| --- | --- | --- |
| Vehicle position | `game.vehicle.pos` (engine-end centre, metres) | `src/sim/vehicle.js` |
| Vehicle attitude | `game.vehicle.theta` (nose toward tower), `game.vehicle.phi` (side tilt / bank); applied as Euler `(-phi, 0, theta, 'XYZ')` in `applyPose()` | `src/sim/vehicle.js` (`bodyAxis()`) |
| Grid fins (booster) | `game.vehicle.fins[0..3]` (rad, fins at +x, −z, −x, +z) | `stepVehicle()` |
| Flaps (Starship) | `game.vehicle.flaps.{fl,fr,al,ar}` (rad, 0 = flat out, + = folded toward the leeward side) | `stepVehicle()` |
| Engines | `game.vehicle.lit`, `.throttle` (0–1), `.gimbal.{x,z}` (rad), `.fuel` | `stepVehicle()` |
| Reentry heating | `game.vehicle.heat` (0–1) | `stepVehicle()` |
| Belly-flop / flip state | `game.vehicle.flipped`, `.flipping`, `.flipAutoActive` | `stepVehicle()` |
| Crash | `game.vehicle.destroyed` (explosion is spawned once per vehicle object) | `mission.js` |
| Arm height | `game.tower.top` (arm-top / catch-rail height) minus `game.tower.dip` (shock-absorber travel after a catch) | `src/sim/tower.js` |
| Arm swing | `game.tower.angle[0]` (+z arm), `game.tower.angle[1]` (−z arm); 0 = closed, `TOWER.armOpenAngle` = open | `stepTower()` |
| Tower status | `game.tower.status`: `standby` / `ready` / `closing` / `caught` / `missed` | `stepTower()` |
| Intro cinematic | `game.intro` (from `introPose(t)`): booster/ship poses, engine flags, camera, captions | `src/sim/intro.js` |
| Catch geometry | `TOWER` constants: arm pivot, length, width, catch rails (`catchX ± catchXTol`), tolerances | `src/sim/constants.js` |

The yellow catch rails (`site.js` → `buildArm`), the dashed window in the HUD alignment display (`src/ui/hud.js`) and `evaluateCatch()` all use the same `TOWER` numbers, so what you see is what is checked.

## Conventions

- World: metres, Y up. Catch point at x = 0, z = 0; tower at negative x; vehicles return from the sea at positive x.
- Model origin: centre of the engine end, +Y toward the nose. Starship's heat shield faces local −X; flaps and catch pins sit at local ±Z.
- Rendering never writes to `game`. Particle effects and camera smoothing keep their own state inside `GameRenderer`.
