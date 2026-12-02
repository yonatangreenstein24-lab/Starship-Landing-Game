// Browser end-to-end test of the built page (dist/play-local.html), driven by
// real keyboard events through Playwright. Run: npm run build && npm run test:e2e
// Set SHOTS=dir to save screenshots of key moments.
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PAGE = 'file://' + join(root, 'dist/play-local.html');
const SHOTS = process.env.SHOTS || '';
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

// The same keyboard autopilot the simulation tests use, bundled for the page.
const pilotJs = (await build({
  entryPoints: [join(root, 'test/pilot.mjs')], bundle: true, write: false, format: 'iife', globalName: '__pilotLib',
})).outputFiles[0].text;

const results = [];
async function check(name, fn) {
  const t0 = Date.now();
  try { await fn(); results.push({ name, ok: true, ms: Date.now() - t0 }); console.log(`ok   - ${name}`); }
  catch (e) { results.push({ name, ok: false, err: e }); console.log(`FAIL - ${name}\n       ${e.message.split('\n').join('\n       ')}`); }
}

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const errors = [];

async function freshPage() {
  const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  // software WebGL compiles shaders and paints the land maps slowly; allow for it
  await page.goto(PAGE, { timeout: 120000 });
  await page.waitForFunction(() => window.__starship, null, { timeout: 120000 });
  await page.mouse.click(640, 300);
  await page.addScriptTag({ content: pilotJs });
  await page.evaluate(() => window.__starship.setRenderPaused(true));
  page.startDifficulty = await page.evaluate(() => window.__starship.game.difficulty);
  // These checks cover the original rules; the easier levels have their own tests.
  await page.evaluate(() => window.__starship.game.setDifficulty('normal'));
  return page;
}
const S = (page) => page.evaluate(() => window.__starship.snapshot());
// Software WebGL is slow, so rendering is paused during scripted flight and resumed for screenshots.
const nextFrames = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));
const shot = async (page, name) => {
  if (!SHOTS) return;
  await page.evaluate(() => window.__starship.setRenderPaused(false));
  await nextFrames(page);
  await page.screenshot({ path: join(SHOTS, name + '.png') });
  await page.evaluate(() => window.__starship.setRenderPaused(true));
};

const KEYMAP = { w: 'KeyW', s: 'KeyS', a: 'KeyA', d: 'KeyD', up: 'ArrowUp', down: 'ArrowDown' };
/** Fly the current stage with the keyboard autopilot, pressing real keys. */
async function flyWithKeys(page, { decide = 1 / 30, maxSeconds = 300, aimOffset, onTick } = {}) {
  await page.evaluate((aim) => { window.__pilot = window.__pilotLib.createPilot({ aimOffset: aim }); }, aimOffset || { x: 0, z: 0 });
  const held = new Set();
  let t = 0;
  while (t < maxSeconds) {
    const st = await page.evaluate((dt) => {
      const g = window.__starship.game;
      return { phase: g.phase, keys: g.phase === 'flight' ? window.__pilot(g, dt) : {} };
    }, decide);
    if (st.phase !== 'flight') break;
    for (const [k, code] of Object.entries(KEYMAP)) {
      if (st.keys[k] && !held.has(code)) { await page.keyboard.down(code); held.add(code); }
      if (!st.keys[k] && held.has(code)) { await page.keyboard.up(code); held.delete(code); }
    }
    await page.evaluate((dt) => window.__starship.advance(dt, dt / 2), decide);
    t += decide;
    if (onTick) await onTick(t);
  }
  for (const code of held) await page.keyboard.up(code);
  return S(page);
}

// ------------------------------------------------------------------ tests

let page = await freshPage();

await check('new players start on Beginner; the difficulty picker switches levels', async () => {
  const p3 = await freshPage();
  assert.equal(p3.startDifficulty, 'beginner');
  await p3.keyboard.press('Space');
  await nextFrames(p3);
  await p3.click('#brief-diff [data-diff="easy"]');
  await nextFrames(p3);
  assert.equal(await p3.evaluate(() => window.__starship.game.difficulty), 'easy');
  assert.match(await p3.textContent('#brief-limits'), /±6 m/);
  await p3.close();
});

await check('intro plays with a visible Skip button right away', async () => {
  assert.equal((await S(page)).phase, 'intro');
  await nextFrames(page);
  assert.ok(await page.isVisible('#btn-skip'), 'skip button visible');
  await page.evaluate(() => window.__starship.setRenderPaused(false));
  await page.waitForTimeout(1200);
  await nextFrames(page);
  assert.equal(await page.evaluate(() => window.__starship.renderError), null);
  await shot(page, '01-intro-pad');
  await page.evaluate(() => window.__starship.setRenderPaused(true));
});

let skippedSnap;
await check('Skip lands on the booster briefing', async () => {
  await page.click('#btn-skip');
  const s = await S(page);
  assert.equal(s.phase, 'briefing');
  assert.equal(s.stage, 'booster');
  await nextFrames(page);
  assert.ok(await page.isVisible('#ov-brief'));
  skippedSnap = s;
  await shot(page, '02-booster-briefing');
});

await check('watching the whole intro reaches the identical starting point', async () => {
  const p2 = await freshPage();
  await p2.evaluate(() => window.__starship.setManual(true));
  await p2.evaluate(() => window.__starship.advance(12));
  await shot(p2, '01b-intro-ascent');
  await p2.evaluate(() => window.__starship.advance(6.5));
  await shot(p2, '01c-intro-staging');
  await p2.evaluate(() => window.__starship.advance(12));
  const watched = await S(p2);
  assert.equal(watched.phase, 'briefing');
  assert.deepEqual(watched, skippedSnap);
  await p2.close();
});

await page.evaluate(() => window.__starship.setManual(true));

await check('Enter takes control; arrow keys do not scroll the page', async () => {
  await page.evaluate(() => {
    window.__defaultPrevented = [];
    window.addEventListener('keydown', (e) => window.__defaultPrevented.push([e.code, e.defaultPrevented]));
  });
  await page.keyboard.press('Enter');
  assert.equal((await S(page)).phase, 'flight');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Space');
  const dp = await page.evaluate(() => window.__defaultPrevented);
  assert.ok(dp.filter(([c]) => c.startsWith('Arrow') || c === 'Space').every(([, p]) => p), JSON.stringify(dp));
  assert.equal(await page.evaluate(() => window.scrollY), 0);
});

await check('steering and throttle work at the same time', async () => {
  await page.keyboard.press('Digit2'); // throttle assist off, so the arrows act directly
  const before = await S(page);
  assert.equal(before.assists.throttle, false);
  await page.keyboard.down('KeyW');
  await page.keyboard.down('KeyD');
  await page.keyboard.down('ArrowUp');
  await page.evaluate(() => window.__starship.advance(0.25, 1 / 120));
  const mid = await S(page);
  await page.keyboard.up('KeyW'); await page.keyboard.up('KeyD'); await page.keyboard.up('ArrowUp');
  assert.ok(mid.vehicle.theta > before.vehicle.theta + 0.02, 'pitched toward the tower');
  assert.ok(mid.vehicle.phi > before.vehicle.phi + 0.02, 'tilted right');
  assert.ok(mid.vehicle.throttle > before.vehicle.throttle + 0.3, 'throttle rose');
  await page.evaluate(() => window.__starship.advance(0.5, 1 / 120));
  const after = await S(page);
  assert.ok(Math.abs(after.vehicle.throttle - mid.vehicle.throttle) < 1e-9, 'throttle held after release');
  await page.keyboard.press('Digit2');
  assert.equal((await S(page)).assists.throttle, true);
});

await check('losing focus releases held keys and pauses', async () => {
  await page.keyboard.down('KeyA');
  assert.equal(await page.evaluate(() => window.__starship.input.state().roll), -1);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  assert.equal(await page.evaluate(() => window.__starship.input.state().roll), 0);
  assert.equal(await page.evaluate(() => window.__starship.game.paused), true);
  await page.keyboard.up('KeyA');
  await page.keyboard.press('KeyP');
  assert.equal(await page.evaluate(() => window.__starship.game.paused), false);
});

await check('sound: unlocks on a key press, follows throttle, M mutes, mix renders clean', async () => {
  assert.equal(await page.evaluate(() => window.__starship.audio.status), 'on', 'audio running after first key press');
  await page.keyboard.down('ArrowUp');
  await page.evaluate(() => window.__starship.advance(1.0, 1 / 120));
  // render a few frames so the follow camera is back on the booster (volume falls off
  // with camera distance), and read the level with the engines still lit
  await page.evaluate(() => window.__starship.setRenderPaused(false));
  await nextFrames(page);
  await nextFrames(page);
  const loud = await page.evaluate(() => window.__starship.audio.dbg.engine);
  await page.evaluate(() => window.__starship.setRenderPaused(true));
  await page.keyboard.up('ArrowUp');
  assert.ok(loud > 0.03, 'engine audible when lit: ' + loud);
  await page.keyboard.press('KeyM');
  await nextFrames(page);
  assert.equal(await page.evaluate(() => window.__starship.audio.dbg.silent), true);
  await page.keyboard.press('KeyM');
  await nextFrames(page);
  assert.equal(await page.evaluate(() => window.__starship.audio.dbg.silent), false);
  const r = await page.evaluate(async () => {
    const { GameAudio } = window.__starship;
    const out = {};
    for (const mode of ['engine', 'explosion', 'clank']) {
      const oc = new OfflineAudioContext(1, 44100 * 3, 44100);
      const a = new GameAudio(); a.muted = false; a.init(oc);
      if (mode === 'engine') {
        const v = { lit: true, throttle: 1, q: 6000, heat: 0.5, pos: { x: 0, y: 100, z: 0 }, vel: { x: 0, y: -50, z: 0 }, kind: 'booster', destroyed: false, caught: false, fuel: 1, spec: { aMax: 24 }, theta: 0, phi: 0 };
        a.update(0.016, { paused: false, intro: null, vehicle: v, phase: 'briefing', tower: { angle: [0.4, 0.4], top: 100 } }, { camPos: { x: 80, y: 100, z: 0 }, focus: true });
      } else if (mode === 'explosion') a.explosion(1); else a.clank(1);
      const d = (await oc.startRendering()).getChannelData(0);
      let peak = 0, sum = 0, bad = 0;
      for (const x of d) { if (!Number.isFinite(x)) bad++; peak = Math.max(peak, Math.abs(x)); sum += x * x; }
      out[mode] = { peak, rms: Math.sqrt(sum / d.length), bad };
    }
    return out;
  });
  for (const [m, x] of Object.entries(r)) {
    assert.equal(x.bad, 0, m + ' has NaN samples');
    assert.ok(x.rms > 0.003, m + ' is silent: ' + JSON.stringify(x));
    assert.ok(x.peak <= 1.0, m + ' clips: ' + JSON.stringify(x));
  }
});

await check('C switches cameras without touching flight state or control directions', async () => {
  await page.evaluate(() => window.__starship.advance(4));
  const a = await S(page);
  await page.keyboard.press('KeyC');
  assert.equal(await page.evaluate(() => window.__starship.view.camera), 'tower');
  const b = await S(page);
  assert.deepEqual(b, a);
  await shot(page, '03-booster-descent-towercam');
  // W still tilts toward the tower (theta > 0) in tower view.
  await page.keyboard.down('KeyW');
  await page.evaluate(() => window.__starship.advance(0.3, 1 / 120));
  await page.keyboard.up('KeyW');
  assert.ok((await S(page)).vehicle.theta > a.vehicle.theta + 0.02);
  await page.keyboard.press('KeyC');
  assert.equal(await page.evaluate(() => window.__starship.view.camera), 'follow');
  await shot(page, '04-booster-descent-follow');
});

await check('booster: fly into the chopsticks with the keyboard and get caught', async () => {
  let switched = false;
  const end = await flyWithKeys(page, {
    onTick: async () => {
      const s = await page.evaluate(() => { const g = window.__starship.game; const v = g.vehicle; return { y: v.pos.y, x: v.pos.x }; });
      if (!switched && s.y < 260 && Math.abs(s.x) < 200) {
        switched = true;
        await shot(page, '05-booster-final-follow');
        await page.keyboard.press('KeyC');
        await shot(page, '06-booster-final-towercam');
      }
    },
  });
  assert.equal(end.phase, 'caught', JSON.stringify(await page.evaluate(() => window.__starship.game.outcome)));
  assert.equal(end.checkpoint.boosterCaught, true);
  await page.evaluate(() => window.__starship.advance(1.0));
  await shot(page, '07-booster-caught-towercam');
  await page.keyboard.press('KeyC');
  await page.evaluate(() => window.__starship.advance(1.0));
  await shot(page, '08-booster-caught-follow');
  await nextFrames(page);
  assert.ok(await page.isVisible('#ov-caught'));
});

await check('checkpoint, mission clock advance, and a clear tower for Starship', async () => {
  const t0 = (await S(page)).missionTime;
  await page.keyboard.press('Enter');
  assert.equal((await S(page)).phase, 'interlude');
  await page.evaluate(() => window.__starship.advance(1.5));
  await shot(page, '09-interlude');
  await page.evaluate(() => window.__starship.advance(4));
  const s = await S(page);
  assert.equal(s.phase, 'briefing');
  assert.equal(s.stage, 'ship');
  assert.ok(s.missionTime > t0 + 3000, 'mission time advanced ~1 h');
  assert.equal(s.tower.status, 'standby');
  assert.ok(s.tower.angle.every((a) => a > 0.4), 'arms open');
  assert.equal(s.tower.top, 90, 'arms at Starship catch height');
  await shot(page, '10-ship-briefing');
});

let shipStart;
await check('Starship: crash explains the reason, keeps booster credit, Retry restarts before reentry', async () => {
  shipStart = await S(page);
  await page.keyboard.press('Enter');
  await page.evaluate(() => window.__starship.advance(3));
  await shot(page, '11-ship-reentry');
  // Turn off flip and throttle assists and do nothing: Starship falls belly-first.
  await page.keyboard.press('Digit4');
  await page.keyboard.press('Digit2');
  for (let i = 0; i < 200; i++) {
    const ph = await page.evaluate(() => { window.__starship.advance(1); return window.__starship.game.phase; });
    if (ph !== 'flight') break;
  }
  const s = await S(page);
  assert.equal(s.phase, 'crashed');
  await page.evaluate(() => window.__starship.advance(1.5));
  await nextFrames(page);
  assert.ok(await page.isVisible('#ov-crash'));
  const reason = await page.textContent('#crash-reason');
  const detail = await page.textContent('#crash-detail');
  assert.ok(reason.length > 5 && detail.length > 20, reason + ' / ' + detail);
  assert.match(detail, /belly-first/);
  await nextFrames(page);
  assert.ok(await page.isVisible('#crash-credit'), 'booster credit message shown');
  assert.equal(s.checkpoint.boosterCaught, true);
  await shot(page, '12-ship-crash');
  await page.keyboard.press('KeyR');
  const r = await S(page);
  assert.equal(r.phase, 'briefing');
  assert.equal(r.stage, 'ship');
  assert.deepEqual(r.vehicle, shipStart.vehicle);
  assert.equal(r.checkpoint.boosterCaught, true);
  await page.keyboard.press('Digit4');
  await page.keyboard.press('Digit2');
});

await check('Starship: belly-flop, flip and catch with the keyboard completes the mission', async () => {
  await page.keyboard.press('Enter');
  assert.equal((await S(page)).phase, 'flight');
  let flipShot = false, finalShot = false;
  const end = await flyWithKeys(page, {
    onTick: async () => {
      const s = await page.evaluate(() => { const v = window.__starship.game.vehicle; return { y: v.pos.y, th: v.theta, flipping: v.flipping || v.flipAutoActive }; });
      if (!flipShot && s.y < 6000 && s.th > 1.2) { flipShot = true; await shot(page, '13-ship-bellyflop'); }
      if (flipShot && !finalShot && s.flipping && s.th < 1.0) { finalShot = true; await shot(page, '14-ship-flip'); }
    },
  });
  assert.equal(end.phase, 'complete', JSON.stringify(await page.evaluate(() => window.__starship.game.outcome)));
  await page.evaluate(() => window.__starship.advance(0.8));
  await shot(page, '15-ship-caught');
  await page.evaluate(() => window.__starship.advance(2));
  await nextFrames(page);
  assert.ok(await page.isVisible('#ov-complete'));
  await shot(page, '16-mission-complete');
});

await check('Restart Mission returns to the intro and clears the checkpoint', async () => {
  await page.click('#btn-restart-win');
  const s = await S(page);
  assert.equal(s.phase, 'intro');
  assert.equal(s.checkpoint.boosterCaught, false);
});

await check('no page errors', async () => {
  const real = errors.filter((e) => !/GL Driver|GPU stall/.test(e));
  assert.deepEqual(real, []);
});

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} browser checks passed`);
process.exit(failed.length ? 1 : 0);
