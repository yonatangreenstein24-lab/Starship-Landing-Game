// Visual review: renders the key moments of the mission in both cameras and
// saves screenshots. Run: npm run build && npm run views  (SHOTS=dir to choose
// where they go; default ./shots). The flight is flown by the same keyboard
// autopilot the tests use, stepped inside the page.
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdirSync } from 'node:fs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PAGE = 'file://' + join(root, 'dist/play-local.html');
const OUT = process.env.SHOTS || join(root, 'shots');
const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
const W = +(process.env.W || 1280), H = +(process.env.H || 720);
mkdirSync(OUT, { recursive: true });

const pilotJs = (await build({
  entryPoints: [join(root, 'test/pilot.mjs')], bundle: true, write: false, format: 'iife', globalName: '__pilotLib',
})).outputFiles[0].text;

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: W, height: H } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(PAGE);
await page.waitForFunction(() => window.__starship);
await page.addScriptTag({ content: pilotJs });
if (process.env.DIFF) await page.evaluate((d) => { window.__diff = d; }, process.env.DIFF); // easy | relaxed | normal
await page.evaluate(() => {
  const S = window.__starship;
  S.setManual(true);
  if (window.__diff) S.game.setDifficulty(window.__diff);
  if (S.renderer) S.renderer.setFixedPixelRatio(1);
  S.setRenderPaused(true);
  // Hide overlays so the 3D view is visible; the HUD stays.
  const st = document.createElement('style');
  st.textContent = '.ov { display: none !important; }';
  document.head.appendChild(st);
  window.__fly = (until, maxT = 400) => {
    const g = S.game;
    const pilot = window.__pilotLib.createPilot();
    const dt = 1 / 60;
    let t = 0;
    const noKeys = { pitch: 0, roll: 0, thrUp: false, thrDown: false };
    while (g.phase === 'flight' && t < maxT) {
      if (until(g)) return true;
      // Starship rides the game's own assists (approach on) so the flip happens where a player's would.
      g.step(dt, g.vehicle.kind === 'ship' ? noKeys : window.__pilotLib.keysToInput(pilot(g, dt)));
      t += dt;
    }
    return until(g);
  };
});

const frames = (n) => page.evaluate((n) => new Promise((r) => {
  let i = 0;
  const f = () => (++i >= n ? r() : requestAnimationFrame(f));
  requestAnimationFrame(f);
}), n);

async function shot(name, cams = ['follow', 'tower'], { settle = 10, dt = 1 / 60 } = {}) {
  for (const cam of cams) {
    const file = `${name}${cams.length > 1 ? '-' + cam : ''}`;
    if (ONLY && !ONLY.test(file)) continue;
    await page.evaluate((c) => { window.__starship.view.camera = c; window.__starship.setRenderPaused(false); }, cam);
    for (let i = 0; i < settle; i++) {
      await page.evaluate((dt) => window.__starship.advance(dt, dt), dt);
      await frames(1);
    }
    await page.screenshot({ path: join(OUT, file + '.png') });
    await page.evaluate(() => window.__starship.setRenderPaused(true));
    const s = await page.evaluate(() => { const g = window.__starship.game; const v = g.vehicle; return v ? `${g.phase} alt=${v.pos.y.toFixed(0)} x=${v.pos.x.toFixed(0)} z=${v.pos.z.toFixed(1)} th=${(v.theta * 57.3).toFixed(0)} thr=${v.throttle.toFixed(2)} tower=${g.tower.status}` : g.phase; });
    console.log(`${file}: ${s}`);
  }
}

async function introAt(t, name) {
  // run the last few seconds before the shot so smoke and exhaust have built up
  await page.evaluate((t) => { const g = window.__starship.game; g.restartMission(); g.introT = Math.max(0, t - 3); window.__starship.setRenderPaused(false); }, t);
  const warm = Math.min(3, t) - 0.1;
  for (let i = 0; i < 20; i++) { await page.evaluate((dt) => window.__starship.advance(dt, dt), warm / 20); await frames(1); }
  await shot(name, ['follow'], { settle: 6 });
}

// ---- intro
await introAt(1.2, '00-intro-establishing');
await introAt(4.4, '01-intro-ignition');
await introAt(7.0, '02-intro-liftoff');
await introAt(12.5, '03-intro-ascent');
await introAt(17.2, '04-intro-staging');
await introAt(21.5, '05-intro-separation');
await introAt(25.5, '06-intro-boostback');

// ---- booster
await page.evaluate(() => { const g = window.__starship.game; g.restartMission(); g.skipIntro(); g.startFlight(); });
await shot('10-booster-start');
await page.evaluate(() => window.__fly((g) => g.vehicle.pos.y < 3000));
await shot('11-booster-3km');
await page.evaluate(() => window.__fly((g) => g.vehicle.pos.y < 600));
await shot('12-booster-burn');
await page.evaluate(() => window.__fly((g) => g.vehicle.pos.y + 65 - g.tower.top < 28));
await shot('13-booster-final', ['follow', 'tower'], { settle: 4 });
await page.evaluate(() => window.__fly((g) => g.phase !== 'flight' || g.tower.status === 'caught'));
await shot('14-booster-capture', ['follow', 'tower'], { settle: 2 });
await shot('15-booster-settled', ['tower', 'follow'], { settle: 60 });

// ---- ship
// ---- interlude: Starship in orbit
await page.evaluate(() => window.__starship.game.continue());
await shot('16-interlude-orbit', ['follow'], { settle: 50 });
await shot('17-interlude-reentry', ['follow'], { settle: 150 });

// ---- ship
await page.evaluate(() => { const g = window.__starship.game; if (g.phase === 'caught') g.continue(); if (g.phase === 'interlude') g.continue(); g.assists.approach = true; g.startFlight(); });
await shot('20-ship-reentry');
await page.evaluate(() => window.__fly((g) => g.vehicle.pos.y < 6000));
await shot('21-ship-bellyflop');
await page.evaluate(() => window.__fly((g) => g.vehicle.flipping && g.vehicle.theta < 60 * Math.PI / 180));
await shot('22-ship-flip', ['follow', 'tower'], { settle: 3 });
await page.evaluate(() => window.__fly((g) => g.vehicle.flipped && g.vehicle.pos.y + 41 - g.tower.top < 28));
await shot('23-ship-final', ['follow', 'tower'], { settle: 4 });
await page.evaluate(() => window.__fly((g) => g.phase !== 'flight' || g.tower.status === 'caught'));
await shot('24-ship-capture', ['follow', 'tower'], { settle: 2 });
await shot('25-ship-settled', ['tower', 'follow'], { settle: 60 });

const perf = await page.evaluate(() => window.__starship.renderStats && window.__starship.renderStats());
if (perf) console.log('render stats', JSON.stringify(perf));
console.log(errors.length ? 'PAGE ERRORS:\n' + errors.join('\n') : 'no page errors');
await browser.close();
