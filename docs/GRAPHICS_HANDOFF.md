# Graphics handoff

The renderer only reads game state; flight, catch and mission logic live in `src/sim/` and never import Three.js.

## Entry point

- `src/render/renderer.js` → `GameRenderer.render(game, view, dt)` is called once per frame from `src/main.js`.
  - `game` is the `Game` instance (`src/sim/mission.js`).
  - `view.camera` is `'follow'` or `'tower'` (toggled with C in `main.js`; camera choice never touches flight state).
- Scene construction: `environment.js` (altitude-aware sky, haze, sun, procedural coastline, ocean, clouds, reflection maps), `site.js` (tower, carriage, chopsticks, launch mount, pad, tank farm), `vehicles.js` (Super Heavy V3 and Starship V3 models, reentry-heating shader), `effects.js` (plumes, plasma sheath, vapour collar, particles), `catch.js` (final-approach catch guide), `space.js` (Earth from space: globe, atmosphere, stars), `terrain.js` (land-cover maps painted at startup: a 72 km map of farm fields, the Rio Grande, lagoons, Laguna Madre, the ship channel, highways and towns, plus a 2.6 m/px map of the launch site), `city.js` (~25k instanced buildings placed from that map: South Padre Island condos, Port Isabel, Laguna Vista, Los Fresnos, Starbase village, Brownsville, Matamoros), `props.js` (bushes, power lines, Highway 4 traffic, parked cars, palms, crawler crane, containers), `textures.js` (procedural canvas textures), `post.js` (bloom and broadcast grade).
- Cameras live in `renderer.js`: `_introCamera()` (the liftoff and separation shot plan), `_flightCamera()` (follow and tower cameras). Camera smoothing, particles and effect timers are renderer state only.

## Where the state comes from

| What is drawn | Read from | Defined in |
| --- | --- | --- |
| Vehicle position | `game.vehicle.pos` (engine-end centre, metres) | `src/sim/vehicle.js` |
| Vehicle attitude | `game.vehicle.theta` (nose toward tower), `game.vehicle.phi` (side tilt / bank); applied as Euler `(-phi, 0, theta, 'XYZ')` in `applyPose()` | `src/sim/vehicle.js` (`bodyAxis()`) |
| Grid fins (booster) | `game.vehicle.fins[0..3]` (rad, fins at +x, −z, −x, +z) | `stepVehicle()` |
| Flaps (Starship) | `game.vehicle.flaps.{fl,fr,al,ar}` (rad, 0 = flat out, + = folded toward the leeward side) | `stepVehicle()` |
| Engines | `game.vehicle.lit`, `.throttle` (0–1), `.gimbal.{x,z}` (rad), `.fuel` | `stepVehicle()` |
| Reentry heating | `game.vehicle.heat` (0–1) scaled per vehicle; glow is applied to surfaces facing `game.vehicle.vel` (direction of travel) | `stepVehicle()` |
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

## Visual notes (graphics pass)

- Super Heavy V3 renders three fixed grid fins; the sim's pitch pair (`fins[1]`/`[3]`) and roll pair (`fins[0]`/`[2]`) are blended per fin by azimuth in `applyControls()`. The fins sit just above the arm tops at a catch, so they never clip the chopsticks.
- Catch pins: the bottom face of each pin is at `spec.pinOffset`, and the top of each yellow catch rail is at `tower.top` (arm-local y = 0). At a catch, `game.tower.top - game.tower.dip` is exactly where the pins rest.
- Booster engines in the plume: 33 during the intro ascent, 13 during the landing burn, dropping to the 3 centre engines below ~42% throttle (with hysteresis). Starship shows 3 sea-level engines in flight and all 6 in the intro.
- The ground is one shader (`landMaterial` in `environment.js`) that samples the far and near land-cover maps and their masks (R built-up, G field/paved, B water), then adds house lots, commercial roofs, crop rows, scrub patches and close-up soil/grass texture, each faded by the pixel footprint so nothing shimmers. Beach and surf are drawn from the shoreline function.
- The haze on every material is patched into three's fog chunks (`environment.js`) so it matches the sky's horizon at every altitude.
- `npm run views` renders the key moments (liftoff, separation, both approaches, both captures) in both cameras into `shots/` for visual review.
- Space shots are renderer-only: from hot staging to the end of the intro, and during the interlude, the ground scene is hidden and `space.js` draws the Earth at 1/100 scale around the camera, with Starbase straight down. The vehicles keep their sim poses. Imagery: NASA Blue Marble (see `src/render/assets/README.md`), embedded by `scripts/build.mjs` as data URLs.
