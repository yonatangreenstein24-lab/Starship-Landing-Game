// Phone test: the same page in an emulated iPhone (touch, landscape and portrait).
// Run: npm run build && node test/e2e-mobile.mjs   (SHOTS=dir saves screenshots)
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PAGE = 'file://' + join(root, 'dist/play-local.html');
const SHOTS = process.env.SHOTS || '';
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const pilotJs = (await build({ entryPoints: [join(root, 'test/pilot.mjs')], bundle: true, write: false, format: 'iife', globalName: '__pilotLib' })).outputFiles[0].text;

const results = [];
async function check(name, fn) {
  try { await fn(); results.push(true); console.log(`ok   - ${name}`); }
  catch (e) { results.push(false); console.log(`FAIL - ${name}\n       ${e.message.split('\n').join('\n       ')}`); }
}

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const iphone = devices['iPhone 13 landscape'];
const ctx = await browser.newContext({ ...iphone });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(PAGE, { timeout: 120000 });
await page.waitForFunction(() => window.__starship, null, { timeout: 120000 });
await page.addScriptTag({ content: pilotJs });
const S = () => page.evaluate(() => window.__starship.snapshot());
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));
const shot = async (name) => {
  if (!SHOTS) return;
  await page.evaluate(() => window.__starship.setRenderPaused(false));
  await frames();
  await page.screenshot({ path: join(SHOTS, name + '.png') });
  await page.evaluate(() => window.__starship.setRenderPaused(true));
};
const center = async (sel) => { const b = await page.locator(sel).boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, b }; };

await check('opens in touch mode with no keyboard prompt', async () => {
  assert.equal(await page.evaluate(() => window.__starship.touchMode), true);
  assert.ok(await page.evaluate(() => document.body.classList.contains('touch')));
  await frames();
  assert.equal(await page.isVisible('#ov-focus'), false);
  assert.ok(await page.isVisible('#btn-skip'));
  await shot('m01-intro-landscape');
});

await check('tap Skip, then tap Take control', async () => {
  await page.tap('#btn-skip');
  assert.equal((await S()).phase, 'briefing');
  await frames();
  await shot('m02-briefing-landscape');
  assert.match(await page.textContent('#brief-keys'), /Left stick/);
  await page.evaluate(() => { window.__starship.setManual(true); window.__starship.setRenderPaused(true); });
  await page.tap('#btn-start');
  assert.equal((await S()).phase, 'flight');
  await frames();
  assert.ok(await page.isVisible('#t-stick'));
  assert.ok(await page.isVisible('#t-thr'));
});

await check('stick tilts the vehicle, slider sets throttle, both at once', async () => {
  await page.evaluate(() => window.__starship.game.toggleAssist('throttle'));
  const before = await S();
  const st = await center('#t-stick');
  const th = await center('#t-thr');
  // finger 1: stick pushed up-right; finger 2 (mouse can only hold one, so set slider after) — test each, then together via state
  await page.mouse.move(st.x, st.y);
  await page.mouse.down();
  await page.mouse.move(st.x + 30, st.y - 50, { steps: 4 });
  const cs = await page.evaluate(() => window.__starship.controlState());
  assert.ok(cs.pitch > 0.4 && cs.roll > 0.1, JSON.stringify(cs));
  await page.evaluate(() => window.__starship.advance(0.4, 1 / 120));
  await page.mouse.up();
  const mid = await S();
  assert.ok(mid.vehicle.theta > before.vehicle.theta + 0.02, 'tilted toward tower');
  assert.ok(mid.vehicle.phi > before.vehicle.phi + 0.01, 'tilted right');
  assert.equal((await page.evaluate(() => window.__starship.controlState())).pitch, 0, 'stick re-centres on release');
  await page.mouse.move(th.x, th.b.y + th.b.height * 0.85);
  await page.mouse.down();
  await page.mouse.move(th.x, th.b.y + th.b.height * 0.2, { steps: 4 });
  const target = (await page.evaluate(() => window.__starship.controlState())).thrTarget;
  assert.ok(target > 0.7, 'slider target ' + target);
  await page.evaluate(() => window.__starship.advance(1.5, 1 / 120));
  await page.mouse.up();
  const after = await S();
  assert.ok(after.vehicle.throttle > 0.7, 'throttle followed the slider: ' + after.vehicle.throttle);
  await page.evaluate(() => window.__starship.advance(0.5, 1 / 120));
  assert.ok(Math.abs((await S()).vehicle.throttle - after.vehicle.throttle) < 1e-9, 'throttle stays after letting go');
  // both together (two fingers): drive the stick and slider state directly
  await page.evaluate(() => { const t = window.__starship.touch; t.pitch = -1; t.thrTarget = 0.2; });
  const both = await page.evaluate(() => window.__starship.controlState());
  assert.equal(both.pitch, -1); assert.equal(both.thrTarget, 0.2);
  await page.evaluate(() => window.__starship.touch.clear());
  await page.evaluate(() => window.__starship.game.toggleAssist('throttle'));
});

await check('Cam button switches camera, II pauses, Resume continues', async () => {
  const a = await S();
  await page.tap('#t-cam');
  assert.equal(await page.evaluate(() => window.__starship.view.camera), 'tower');
  assert.deepEqual(await S(), a);
  await page.tap('#t-cam');
  await page.tap('#t-pause');
  assert.equal(await page.evaluate(() => window.__starship.game.paused), true);
  await frames();
  assert.ok(await page.isVisible('#ov-pause'));
  assert.match(await page.textContent('#pause-assists'), /stick/);
  await shot('m03-pause-landscape');
  await page.tap('#btn-resume');
  assert.equal(await page.evaluate(() => window.__starship.game.paused), false);
});

await check('booster catch flown through the touch controls', async () => {
  await page.evaluate(() => { window.__p = window.__pilotLib.createPilot(); });
  let shotTaken = false;
  for (let i = 0; i < 3000; i++) {
    const st = await page.evaluate(() => {
      const S = window.__starship, g = S.game;
      for (let n = 0; n < 8 && g.phase === 'flight'; n++) {
        const k = window.__p(g, 1 / 60);
        // stick instead of keys
        S.touch.pitch = (k.w ? 1 : 0) - (k.s ? 1 : 0);
        S.touch.roll = (k.d ? 1 : 0) - (k.a ? 1 : 0);
        S.touch.thrTarget = null;
        S.advance(1 / 60, 1 / 60);
      }
      return { phase: g.phase, y: g.vehicle.pos.y };
    });
    if (st.phase !== 'flight') break;
    if (!shotTaken && st.y < 150) { shotTaken = true; await shot('m04-final-landscape'); }
  }
  await page.evaluate(() => window.__starship.touch.clear());
  const s = await S();
  assert.equal(s.phase, 'caught', JSON.stringify(await page.evaluate(() => window.__starship.game.outcome)));
  await page.evaluate(() => window.__starship.advance(2));
  await frames();
  assert.ok(await page.isVisible('#btn-continue'));
  await shot('m05-caught-landscape');
});

await check('portrait layout: controls and HUD stay on screen without overlapping', async () => {
  await page.setViewportSize({ width: 390, height: 664 });
  await page.tap('#btn-continue');
  await page.evaluate(() => window.__starship.advance(5));
  await page.tap('#btn-start');
  await page.evaluate(() => window.__starship.advance(2));
  await frames();
  await shot('m06-ship-portrait');
  const vw = 390, vh = 664;
  const boxes = {};
  for (const id of ['#t-stick', '#t-thr', '#t-cam', '#t-pause', '#hud-align', '#hud-telemetry', '#hud-clock', '#hud-status', '#snd-btn', '#rotate-hint']) {
    const b = await page.locator(id).boundingBox();
    assert.ok(b, id + ' visible');
    assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.width <= vw + 1 && b.y + b.height <= vh + 1, id + ' on screen ' + JSON.stringify(b));
    boxes[id] = b;
  }
  const overlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  const ids = Object.keys(boxes);
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    assert.ok(!overlap(boxes[ids[i]], boxes[ids[j]]), `${ids[i]} overlaps ${ids[j]}`);
  }
  assert.ok(await page.isVisible('#rotate-hint'));
});

await check('landscape layout: controls and HUD do not overlap', async () => {
  await page.setViewportSize({ width: 844, height: 390 });
  await frames();
  await shot('m07-ship-landscape');
  const boxes = {};
  for (const id of ['#t-stick', '#t-thr', '#t-cam', '#t-pause', '#hud-align', '#hud-telemetry', '#hud-clock', '#hud-status', '#snd-btn']) boxes[id] = await page.locator(id).boundingBox();
  const overlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  const ids = Object.keys(boxes);
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    assert.ok(!overlap(boxes[ids[i]], boxes[ids[j]]), `${ids[i]} overlaps ${ids[j]}: ${JSON.stringify(boxes[ids[i]])} ${JSON.stringify(boxes[ids[j]])}`);
  }
  assert.equal(await page.isVisible('#rotate-hint'), false);
});

await check('no page errors', async () => { assert.deepEqual(errors.filter((e) => !/GL Driver|GPU stall/.test(e)), []); });

await browser.close();
console.log(`\n${results.filter(Boolean).length}/${results.length} phone checks passed`);
process.exit(results.every(Boolean) ? 0 : 1);
