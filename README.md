# Starship Landing

A browser 3D game: fly Super Heavy and then Starship V3 back to the launch tower and into the automatic chopstick catch.

## Play

- **Artifact:** the private Claude Artifact is built from `dist/starship-landing.html`.
- **From disk:** open `dist/play-local.html` in a browser (Safari, Chrome or Firefox on a Mac). It is the same build, wrapped in a standard page.

## The mission

1. **Launch and hot staging** (cinematic, skippable with the button or Space). Skipping and watching both end at the same starting point.
2. **Super Heavy** – you take over just before the booster's atmospheric return, already heading back to the launch site. Steer with the grid fins, let the landing burn slow you, and hover into the gap between the arms.
3. **Checkpoint** – after the booster catch the mission clock jumps about an hour ahead; the tower is clear and the arms are reset for Starship.
4. **Starship V3** – take over just before reentry. Glide belly-first with the flaps, flip upright, fly the landing burn and settle between the arms.

A crash shows the main reason in plain English. **Retry** restarts the vehicle you lost just before its reentry (the booster catch is kept); **Restart mission** starts over from the launch.

## On a phone or tablet

Open the same Artifact on a phone (for example in the Claude iPhone app) and it switches to a touch version automatically: a stick bottom-left to tilt (push up = toward the tower), a throttle slider bottom-right (drag to set, it stays where you leave it), and Cam and pause (II) buttons top-right. Flight assists are in the pause menu. Landscape gives the widest view; portrait works too. Manual Starship flip on touch: slide throttle above 25% and pull the stick down.

## Controls

| Key | Action |
| --- | --- |
| W / S | Tilt toward / away from the tower (thrust and fins follow the tilt) |
| A / D | Tilt left / right |
| ↑ / ↓ (hold) | Raise / lower throttle; it stays where you leave it |
| C | Switch follow camera ↔ tower camera |
| 1 – 4 | Toggle Stability, Throttle, Approach and Flip assists |
| M | Mute / unmute sound (also the Sound button, top-left) |
| P / Esc | Pause |
| Enter / Space | Skip intro, take control, continue |
| R | Retry after a crash |

Manual Starship flip (Flip assist off): at about 1 km **raise throttle above 25% and hold S**. S with the engines off only brakes the glide. Stay a little short of the tower before the flip – it carries you forward.

### Difficulty

Pick **Beginner**, **Easy**, **Relaxed** or **Normal** on the briefing card (or in the pause menu). New players start on Beginner, and the choice is remembered. Easier levels never fly for you: left alone, the vehicle crashes (assists off) or hovers short of the tower (default assists) until you line it up.

- **Beginner:** each vehicle starts on course for the tower and arrives a few tens of metres short of the arms. Near the arms, sideways drift stops by itself a moment after you let go of a key. The catch window is huge (±9 m along the rails, ±3.2 m sideways, up to 10 m/s and 15°), with 2.5× propellant, no wind and slow motion (×0.6).
- **Easy / Relaxed:** wider catch windows, some drift damping near the arms, a closer start, more propellant, calmer wind and some slow motion.
- **Normal:** the original challenge. The catch rule below is for Normal.

The catch rails, the 3D catch guide and the HUD box all resize to the active level. Settings live in `DIFFICULTY` in `src/sim/constants.js`.

### Catch rule

The pins must reach the arm tops while the vehicle is upright (< 6°), within 1.6 m of centre between the arms, within 4 m of the middle of the yellow catch rails, descending slower than 4.5 m/s and moving sideways slower than 3 m/s. The yellow rails drawn on the arms and the dashed box in the alignment display are generated from the same constants (`TOWER` in `src/sim/constants.js`) that the catch check uses.

## Development

```bash
npm install
npm run build      # -> dist/starship-landing.html and dist/play-local.html
npm test           # headless simulation tests (both catches, crashes, checkpoint, retry)
npm run test:e2e   # browser test of the built page with real keyboard input
npm run test:mobile # same page on an emulated iPhone with the touch controls
npm run views      # screenshots of the key moments in both cameras -> shots/
```

### Layout

- `src/sim/` – flight model, tower/catch rules, mission state machine and the intro timeline. No DOM or Three.js; tests run it directly.
- `src/render/` – Three.js scene. `renderer.js` is the entry point.
- `src/ui/hud.js` – HUD, alignment display and overlays.
- `src/audio.js` – generated sound (engines, wind, reentry roar, arms, catch, crashes, warning beeps); starts on the first key press or click.
- `src/touch.js` – on-screen stick, throttle slider and buttons for touch screens.
- `src/input.js` – keyboard handling (held keys cleared when focus is lost).
- `src/main.js` – wiring and frame loop.
- `test/pilot.mjs` – keyboard autopilot that presses only the player's keys; used by both test suites.

See [docs/GRAPHICS_HANDOFF.md](docs/GRAPHICS_HANDOFF.md) for where the renderer gets its state.

Desktop (Mac app) and iPhone versions are future projects.
