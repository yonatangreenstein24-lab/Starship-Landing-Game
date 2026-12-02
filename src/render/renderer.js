// Rendering entry point. GameRenderer.render(game, view, dt) reads everything it
// draws from the game object: vehicle pose (pos/theta/phi), grid-fin and flap
// angles, engine state (lit/throttle/gimbal), heat, velocity, and tower arm state
// (top/angle/dip/status). It never writes to game state; camera smoothing, particles
// and effect timers live here.
import * as THREE from 'three';
import { TOWER, airDensity } from '../sim/constants.js';
import { bodyAxis, pinPoint } from '../sim/vehicle.js';
import { buildEnvironment, updateEnvironment, SUN_DIR } from './environment.js';
import { buildSite, updateSite } from './site.js';
import { buildBooster, buildShip, applyPose, applyControls } from './vehicles.js';
import { updatePlume, ParticleField } from './effects.js';
import { buildCatchGuide, updateCatchGuide, flashCatch } from './catch.js';
import { createPost } from './post.js';
import { buildSpace, updateSpace } from './space.js';
import { buildCity } from './city.js';
import { buildProps } from './props.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const tmpV = V(), tmpA = V(), tmpB = V();
const UP = V(0, 1, 0);
const DEG = Math.PI / 180;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const lerp = (a, b, k) => a + (b - a) * k;

const INTRO_LIFTOFF = 5, INTRO_STAGING = 16.5;
// Tower camera: on a short boom off the tower's sunlit side, above the arms.
const TOWER_CAM = V(TOWER.faceX + 6, 141, 34);

export class GameRenderer {
  constructor(canvas, { mobile = false } = {}) {
    this.mobile = mobile;
    const r = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.maxPR = Math.min(window.devicePixelRatio || 1, mobile ? 1.5 : 2);
    this.pr = this.maxPR;
    r.setPixelRatio(this.pr);
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 0.9;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer = r;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.5, 400000);
    const tb = performance.now();
    this.env = buildEnvironment(this.scene, r, { mobile });
    const te = performance.now();
    this.site = buildSite(this.scene);
    this.booster = buildBooster();
    this.ship = buildShip();
    this.scene.add(this.booster.root, this.ship.root);
    this.catchGuide = buildCatchGuide(this.scene);
    this.city = buildCity(this.scene, this.env.landMaps, { mobile });
    const tc = performance.now();
    this.props = buildProps(this.scene, this.env.landMaps, { mobile });
    this.buildMs = { environment: Math.round(te - tb), city: Math.round(tc - te), props: Math.round(performance.now() - tc) };
    this.space = buildSpace(this.scene);
    this.spaceOn = false;
    this.smoke = new ParticleField(2600);
    this.fire = new ParticleField(1400, { additive: true });
    this.scene.add(this.smoke.points, this.fire.points);
    // camera boom on the tower (hidden while looking through it)
    const boomMat = new THREE.MeshStandardMaterial({ color: 0x5a5f64, metalness: 0.6, roughness: 0.5 });
    const boomLen = Math.hypot(TOWER_CAM.x - TOWER.faceX + 0.5, TOWER_CAM.z - TOWER.columnHalf);
    this.boom = new THREE.Group();
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.6, boomLen), boomMat);
    arm.position.set((TOWER_CAM.x + TOWER.faceX - 0.5) / 2, TOWER_CAM.y + 0.6, (TOWER_CAM.z + TOWER.columnHalf) / 2);
    arm.rotation.y = Math.atan2(TOWER_CAM.x - TOWER.faceX + 0.5, TOWER_CAM.z - TOWER.columnHalf);
    const housing = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.8, 1.4), boomMat);
    housing.position.copy(TOWER_CAM);
    this.boom.add(arm, housing);
    this.boom.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    this.scene.add(this.boom);

    this.time = 0;
    this.cam = { offset: null, fov: 45, mode: null, look: null, shake: 0 };
    this.explodedFor = null;
    this.emitAcc = { ground: 0, launch: 0, wake: 0, vent: 0, vapor: 0 };
    this.lastStatus = null;
    this.lastVehicle = null;
    this.engineMode = { booster: 3 };
    this.perf = { acc: 0, n: 0, ema: 16, lastAdjust: 0, lastNow: 0 };
    this.fixedPR = null;
    this.shake = 0;
    this.catchFxT = 99;
    // Bloom + broadcast grade; fall back to direct rendering if the GPU can't do it.
    try { this.post = createPost(r, this.scene, this.camera, { mobile }); } catch (err) { console.warn('post-processing unavailable', err); this.post = null; }
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    const w = window.innerWidth || 800, h = window.innerHeight || 600;
    const pr = this.fixedPR || this.pr;
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    if (this.post) this.post.setSize(w, h, pr);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Fix the pixel ratio (tests/screenshots) or pass null to return to adaptive resolution. */
  setFixedPixelRatio(pr) { this.fixedPR = pr; this.resize(); }

  stats() {
    const info = this.renderer.info;
    return { build: this.buildMs, pixelRatio: this.fixedPR || this.pr, frameMs: +this.perf.ema.toFixed(1), calls: info.render.calls, triangles: info.render.triangles, smoke: this.smoke.live, fire: this.fire.live };
  }

  // Keep the Artifact responsive: lower the resolution when frames run long, and climb
  // back when the frame rate is steady. A 60 Hz display never runs faster than ~16.7 ms,
  // so "steady" means near the refresh rate; a level that caused a drop right after a
  // raise is not retried for a minute.
  _adaptResolution() {
    const now = performance.now();
    const p = this.perf;
    if (p.lastNow) {
      const ms = Math.min(100, now - p.lastNow);
      p.ema += (ms - p.ema) * 0.05;
    }
    p.lastNow = now;
    if (this.fixedPR || document.hidden) return;
    const floor = this.mobile ? 0.75 : (p.ema > 45 ? 0.75 : 1);
    const since = now - p.lastAdjust;
    let next = this.pr;
    if (p.ema > 23 && since > 1500 && this.pr > floor) {
      next = Math.max(floor, this.pr - 0.25);
      if (p.lastRaise && now - p.lastRaise < 5000) { p.ceiling = next; p.ceilingUntil = now + 60000; }
    } else if (p.ema < 18.5 && since > 4000 && this.pr < this.maxPR) {
      const cap = p.ceiling && now < p.ceilingUntil ? p.ceiling : this.maxPR;
      if (this.pr < cap) { next = Math.min(cap, this.pr + 0.25); p.lastRaise = now; }
    }
    if (next !== this.pr) { this.pr = next; this.resize(); p.lastAdjust = now; p.ema = 17; }
  }

  render(game, view, dt) {
    this._adaptResolution();
    this.time += dt;
    const t = this.time;
    if (!this.spaceOn) this.props.update(t, dt);
    updateSite(this.site, game.tower, game.rules);
    this.boom.visible = !(view.camera === 'tower' && !game.intro && game.phase !== 'interlude');

    let focus, shadowSpan = 150;
    const intro = game.intro;
    let activeModel = null;
    if (intro) {
      this.booster.root.visible = this.ship.root.visible = true;
      const bActive = intro.t < INTRO_STAGING ? 33 : 13;
      // Hot staging and boostback really happen ~65-80 km up: those shots play in space.
      const inSpace = intro.t >= INTRO_STAGING;
      this._poseFrom(this.booster, intro.booster, inSpace ? 0.02 : airDensity(intro.booster.pos.y), t, bActive, null);
      this._poseFrom(this.ship, intro.ship, inSpace ? 0.01 : airDensity(intro.ship.pos.y), t, 6, null);
      if (intro.smoke > 0) this._launchSmoke(intro, dt);
      if (intro.flash > 0) this._stagingFlash(intro, dt);
      const c = this._introCamera(intro, dt);
      this.camera.position.copy(c.pos);
      this.camera.lookAt(c.target);
      this._setFov(c.fov, 1);
      this.cam.offset = null;
      focus = c.focus;
      shadowSpan = c.shadowSpan;
      this.catchGuide.group.visible = false;
      this._setSpace(inSpace);
      if (inSpace) {
        const cp = this.camera.position;
        this._spaceAlt = 64000 + (cp.y - 1700) * 4 + (intro.t - INTRO_STAGING) * 900;
        updateSpace(this.space, cp, this._spaceAlt, 48000 + cp.x * 3, 9000, t);
      }
    } else if (game.phase === 'interlude') {
      const o = this._orbitShot(game, dt);
      focus = o.focus; shadowSpan = o.span;
    } else {
      this._setSpace(false);
      const v = game.vehicle;
      const active = v.kind === 'booster' ? this.booster : this.ship;
      const other = v.kind === 'booster' ? this.ship : this.booster;
      activeModel = active;
      other.root.visible = false;
      active.root.visible = !v.destroyed;
      if (this.lastVehicle !== v) { this.lastVehicle = v; this.lastStatus = null; this.smoke.clear(); this.fire.clear(); this.engineMode.booster = 3; }
      const n = v.kind === 'booster' ? this._boosterEngines(v) : 3;
      this._poseFrom(active, v, airDensity(v.pos.y), t, n, v);
      if (v.destroyed && this.explodedFor !== v) { this.explodedFor = v; this._explode(v); }
      if (!v.destroyed) { this._groundEffects(v, dt); this._flightEffects(active, v, dt, game); }
      if (v.caught) this._caughtEffects(v, dt);
      if (game.tower.status === 'caught' && this.lastStatus !== 'caught' && this.lastStatus !== null) this._catchContact(active, v, game);
      this.lastStatus = game.tower.status;
      const cf = this._flightCamera(game, view, dt);
      focus = cf.focus; shadowSpan = cf.span;
      updateCatchGuide(this.catchGuide, this.site, active, game, dt);
    }
    if (intro) { this.catchGuide.vis = 0; }
    this.smoke.update(dt);
    this.fire.update(dt);
    this._snapShadow(focus, shadowSpan);
    const envCam = this.spaceOn ? tmpB.set(this.camera.position.x, this._spaceAlt, this.camera.position.z) : this.camera.position;
    updateEnvironment(this.env, tmpA, t, envCam, shadowSpan);
    if (this.spaceOn) this.scene.fog.density = 0;
    // Depth precision where the action is.
    const nd = this.camera.position.distanceTo(tmpV.set(focus.x, focus.y, focus.z));
    this.camera.near = clamp(nd * 0.008, 0.4, 30);
    this.camera.updateProjectionMatrix();
    this._cameraShake(game, dt);
    if (this.post) this.post.render(t, dt);
    else this.renderer.render(this.scene, this.camera);
    void activeModel;
  }

  /** Space shots: hide the ground scene and show the globe, stars and black sky. */
  _setSpace(on) {
    if (this.spaceOn === on) return;
    this.spaceOn = on;
    const env = this.env;
    for (const o of [env.sky, env.land, env.ocean, env.clouds, this.site.site, this.city.mesh, this.city.extras, this.props.group]) o.visible = !on;
    this.space.group.visible = on;
    if (on) { this.smoke.clear(); }
  }

  // Interlude: Starship coasting in orbit over the Gulf, swinging belly-first as reentry begins.
  _orbitShot(game, dt) {
    this._setSpace(true);
    const T = game.phaseT || 0;
    this.booster.root.visible = false;
    const ship = this.ship;
    ship.root.visible = true;
    const S = V(0, 60000, 0);
    const theta = lerp(70, 90, smoothstep(0.3, 3.8, T)) * DEG;
    this._poseFrom(ship, { pos: S, theta, phi: 0.06 * Math.sin(T * 0.6), lit: false, throttle: 0, flaps: { fl: 0.35, fr: 0.35, al: 0.35, ar: 0.35 } }, 0, this.time, 3, null);
    const heat = smoothstep(2.4, 4.4, T) * 0.4;
    ship.heat.uHeat.value = heat;
    ship.heat.uFlow.value.set(-0.97, -0.24, 0).normalize();
    const gm = ship.glow.material.uniforms;
    gm.uIntensity.value = heat * 0.9; gm.uFlow.value.copy(ship.heat.uFlow.value); gm.uBottom.value = 0;
    ship.glow.visible = heat > 0.01;
    const ax = { x: -Math.sin(theta), y: Math.cos(theta) };
    const center = V(S.x + ax.x * 26, S.y + ax.y * 26, S.z);
    const a = 0.55 + T * 0.05;
    this.camera.position.set(center.x + Math.cos(a) * 120, center.y + 34, center.z + Math.sin(a) * 120);
    this.camera.lookAt(center.x - 6, center.y - 10, center.z);
    this._setFov(38, 1);
    this._spaceAlt = 160000 - T * 2500;
    updateSpace(this.space, this.camera.position, this._spaceAlt, 380000 - T * 7800, 26000, this.time);
    this.catchGuide.group.visible = false;
    this.catchGuide.vis = 0;
    void dt;
    return { focus: center, span: 45 };
  }

  // Booster landing burn uses 13 engines, dropping to the 3 centre engines at low throttle.
  _boosterEngines(v) {
    const m = this.engineMode;
    if (m.booster === 13 && v.throttle < 0.42) m.booster = 3;
    else if (m.booster === 3 && v.throttle > 0.58) m.booster = 13;
    return m.booster;
  }

  _poseFrom(model, src, density, t, active, v) {
    applyPose(model, src.pos, src.theta, src.phi);
    applyControls(model, src);
    updatePlume(model.plume, src.throttle, src.lit, density, t, active);
    if (src.gimbal) model.plume.rotation.set(src.gimbal.z * 0.5, 0, -src.gimbal.x * 0.5);
    else model.plume.rotation.set(0, 0, 0);
    const thr = src.lit ? src.throttle : 0;
    model.light.intensity = src.lit ? (model.kind === 'booster' ? 2600 : 1900) * thr * (active > 6 ? 1.8 : 1) : 0;
    // nozzle interiors glow for running engines
    const eg = model.engines;
    const on = (k, need) => { if (eg[k]) eg[k].glow.material.opacity = src.lit && active >= need ? 0.35 + 0.65 * thr : 0; };
    if (model.kind === 'booster') { on('centre', 3); on('inner', 13); on('outer', 33); } else { on('sl', 3); on('vac', 6); }
    // reentry heating, from the sim's heat value and direction of travel
    const hu = model.heat;
    let vh = 0;
    if (v) {
      const sp = Math.hypot(v.vel.x, v.vel.y, v.vel.z);
      if (sp > 1) hu.uFlow.value.set(v.vel.x / sp, v.vel.y / sp, v.vel.z / sp);
      vh = model.kind === 'ship' ? Math.min(1, (v.heat || 0) * 1.25) : Math.min(0.5, (v.heat || 0) * 0.5);
    }
    hu.uHeat.value = vh;
    hu.uHeatTime.value = t;
    const gm = model.glow.material.uniforms;
    gm.uIntensity.value = model.kind === 'ship' ? vh * 1.0 : vh * 0.35;
    gm.uTime.value = t;
    gm.uFlow.value.copy(hu.uFlow.value);
    gm.uBottom.value = model.kind === 'booster' ? 1 : 0;
    model.glow.visible = gm.uIntensity.value > 0.01;
    if (model.vapor) {
      let f = 0;
      if (v) {
        const sp = Math.hypot(v.vel.x, v.vel.y, v.vel.z);
        const a = Math.max(295, 340 - 0.0041 * v.pos.y);
        const mach = sp / a;
        f = Math.exp(-Math.pow((mach - 1.0) / 0.13, 2)) * clamp(density * 2.2, 0, 1);
      }
      model.vapor.material.uniforms.uIntensity.value = f;
      model.vapor.material.uniforms.uTime.value = t;
      model.vapor.visible = f > 0.02;
    }
  }

  _setFov(f, k) {
    this.cam.fov += (f - this.cam.fov) * k;
    this.camera.fov = this.cam.fov;
  }

  /** Point the camera from pos so all pts fit; returns { dir, fov } (vertical fov, degrees). */
  _frame(pos, pts, aspect) {
    const dir = V();
    for (const p of pts) dir.add(tmpV.subVectors(p, pos).normalize());
    dir.normalize();
    let hv = 0, hh = 0;
    for (let iter = 0; iter < 3; iter++) {
      const right = V().crossVectors(dir, UP).normalize();
      const up = V().crossVectors(right, dir).normalize();
      let y0 = Infinity, y1 = -Infinity, p0 = Infinity, p1 = -Infinity;
      for (const p of pts) {
        tmpV.subVectors(p, pos);
        const f = Math.max(1e-3, tmpV.dot(dir));
        const yaw = Math.atan2(tmpV.dot(right), f), pit = Math.atan2(tmpV.dot(up), f);
        y0 = Math.min(y0, yaw); y1 = Math.max(y1, yaw); p0 = Math.min(p0, pit); p1 = Math.max(p1, pit);
      }
      const yc = (y0 + y1) / 2, pc = (p0 + p1) / 2;
      hh = (y1 - y0) / 2; hv = (p1 - p0) / 2;
      dir.applyAxisAngle(up, -yc);
      const right2 = V().crossVectors(dir, UP).normalize();
      dir.applyAxisAngle(right2, pc).normalize();
    }
    const half = Math.max(hv, Math.atan(Math.tan(hh) / aspect));
    return { dir, fov: (2 * half) / DEG };
  }

  // ---------------------------------------------------------------- intro director

  _introCamera(intro, dt) {
    const t = intro.t;
    const b = intro.booster, s = intro.ship;
    const ax = (o) => ({ x: -Math.sin(o.theta), y: Math.cos(o.theta) });
    const bAx = ax(b), sAx = ax(s);
    const bBot = V(b.pos.x, b.pos.y, 0), bTop = V(b.pos.x + bAx.x * 71, b.pos.y + bAx.y * 71, 0);
    const sBot = V(s.pos.x, s.pos.y, 0), sTop = V(s.pos.x + sAx.x * 52, s.pos.y + sAx.y * 52, 0);
    const aspect = this.camera.aspect;
    const stackMid = V().addVectors(bBot, sTop).multiplyScalar(0.5);
    let pos, target, fov, focus = stackMid, shadowSpan = 160;
    const shake = (amp) => V((Math.sin(t * 37) + Math.sin(t * 23.3)) * amp, (Math.sin(t * 41.7) + Math.sin(t * 29.1)) * amp, 0);
    if (t < INTRO_LIFTOFF) {
      // A: establishing shot from the beach: full stack, tower and tank farm, slow push-in.
      const k = smoothstep(0, INTRO_LIFTOFF, t);
      // From the south, so South Padre Island's skyline sits on the horizon beside the tower.
      pos = V(90 - 15 * k, 6, 980 - 90 * k);
      const frA = this._frame(pos, [V(0, 0, 0), V(0, 152, 0), V(-23, 160, 0), V(-25, 0, 40), V(420, 60, -7000)], aspect);
      target = pos.clone().addScaledVector(frA.dir, 1000);
      fov = frA.fov * 1.15;
      if (t > 2.4) pos.add(shake(0.06 * smoothstep(2.4, 4.6, t)));
      focus = V(-10, 60, 0);
    } else if (t < INTRO_LIFTOFF + 4.2) {
      // B: liftoff, low and close by the pad, tilting up as the stack clears the tower.
      const tt = t - INTRO_LIFTOFF;
      pos = V(190, 4, 290);
      const pts = [bBot.clone().add(V(0, -6, 0)), sTop, V(-18, 150, 0), V(0, 10, 0)];
      const fr = this._frame(pos, pts, aspect);
      target = pos.clone().addScaledVector(fr.dir, 1000);
      fov = clamp(fr.fov * 1.12, 20, 62);
      pos.add(shake(0.18 * (1 - tt / 4.2)));
      focus = V(0, 60, 0);
    } else if (t < INTRO_STAGING) {
      // C: long-lens tracking shot from far down the coast, the plume trailing the stack.
      pos = V(1250, 12, 1650);
      const pts = [bBot.clone().add(V(-bAx.x * 50, -bAx.y * 50, 0)), sTop];
      const fr = this._frame(pos, pts, aspect);
      target = pos.clone().addScaledVector(fr.dir, 1000);
      fov = clamp(fr.fov * 1.35, 1.2, 40);
      focus = stackMid;
      shadowSpan = 110;
    } else if (t < INTRO_STAGING + 6.2) {
      // D: side-on to the flight path for hot staging, so the separation reads left/right.
      const anchor = this._stageAnchor || (this._stageAnchor = bTop.clone());
      // above the stack, looking down across the Earth behind it
      pos = V(anchor.x - 60, anchor.y + 120, 380);
      const pts = [bBot, bTop, sBot, sTop];
      const fr = this._frame(pos, pts, aspect);
      target = pos.clone().addScaledVector(fr.dir, 1000);
      const want = clamp(fr.fov * 1.45, 16, 70);
      this._stageFov = this._stageFov ? this._stageFov + (want - this._stageFov) * Math.min(1, dt * 2.5) : want;
      fov = this._stageFov;
      focus = V().addVectors(bTop, sBot).multiplyScalar(0.5);
      shadowSpan = 140;
    } else {
      // E: chase Super Heavy through its flip toward home.
      const bc = V(b.pos.x + bAx.x * 35, b.pos.y + bAx.y * 35, 0);
      pos = bc.clone().add(V(70, 18, 175));
      const fr = this._frame(pos, [bBot, bTop], aspect);
      target = pos.clone().addScaledVector(fr.dir, 1000);
      fov = clamp(fr.fov * 1.6, 20, 55);
      focus = bc;
      shadowSpan = 60;
    }
    if (t < INTRO_STAGING) { this._stageAnchor = null; this._stageFov = null; }
    return { pos, target, fov, focus, shadowSpan };
  }

  // ---------------------------------------------------------------- flight cameras

  _flightCamera(game, view, dt) {
    const v = game.vehicle;
    const ax = bodyAxis(v);
    const H = v.spec.height;
    const center = V(v.pos.x + ax.x * H * 0.5, v.pos.y + ax.y * H * 0.5, v.pos.z + ax.z * H * 0.5);
    const bottom = V(v.pos.x, v.pos.y, v.pos.z);
    const topP = V(v.pos.x + ax.x * H, v.pos.y + ax.y * H, v.pos.z + ax.z * H);
    const top = game.tower.top - game.tower.dip;
    const catchPt = V(TOWER.catchX, top, 0);
    const pp = pinPoint(v);
    const switched = this.cam.mode !== view.camera;
    this.cam.mode = view.camera;
    const aspect = this.camera.aspect;

    if (game.phase === 'interlude') {
      const a = this.time * 0.06 + 0.6;
      this.camera.position.set(Math.cos(a) * 300 - 10, 70, Math.sin(a) * 300 + 40);
      this.camera.lookAt(-10, 82, 0);
      this._setFov(34, 1);
      return { focus: V(-10, 60, 0), span: 150 };
    }

    const horiz = Math.hypot(pp.x - catchPt.x, pp.z);
    const hPins = pp.y - catchPt.y;
    const dCatch = Math.hypot(horiz, hPins);
    // Shadow focus: the whole tower and the vehicle once close; the vehicle alone up high.
    const nearTower = smoothstep(900, 350, dCatch);
    const shadow = nearTower > 0.5
      ? { focus: V(-8, clamp(center.y * 0.5, 50, 110), 0), span: 155 }
      : { focus: center, span: H * 0.85 + 15 };

    if (view.camera === 'tower') {
      // Webcast shot from the tower boom: long lens out to sea, then a wide two-shot of the
      // vehicle and both arms (with the carriage) as it comes into the gap.
      const cp = TOWER_CAM.clone();
      this.camera.position.copy(cp);
      const lead = V(v.vel.x, v.vel.y, v.vel.z).multiplyScalar(0.25);
      if (lead.length() > 25) lead.setLength(25);
      const vPts = [bottom.clone().add(lead), topP.clone().add(lead)];
      if (v.lit) vPts.push(bottom.clone().add(V(-ax.x, -ax.y, -ax.z).multiplyScalar(18)));
      const fv = this._frame(cp, vPts, aspect);
      const fvFov = clamp(fv.fov * 1.9 + 0.8, 1.2, 60);
      const tipX = TOWER.faceX + TOWER.armLength;
      const tPts = [...vPts,
        V(tipX * 0.96, top, 9), V(tipX * 0.96, top, -9), V(TOWER.faceX + 1, top - 4, 7.5), V(TOWER.faceX + 1, top - 4, -7.5), V(TOWER.faceX - 2, top + 3, 0)];
      const fa = this._frame(cp, tPts, aspect);
      const faFov = fa.fov * 1.12 + 3;
      const nearW = smoothstep(800, 220, dCatch);
      const maxFov = 72;
      const sAll = nearW * clamp((maxFov - fvFov) / Math.max(1e-3, faFov - fvFov), 0, 1);
      const dir = fv.dir.clone().lerp(fa.dir, sAll).normalize();
      const fov = clamp(lerp(fvFov, faFov, sAll), 1.2, maxFov);
      this.camera.lookAt(tmpV.copy(cp).add(dir));
      // zoom like an operator: widen quickly, tighten gently
      const k = fov > this.cam.fov ? 1 - Math.exp(-dt * 9) : 1 - Math.exp(-dt * 2.2);
      this._setFov(fov, switched ? 1 : k);
      return shadow;
    }

    // Follow camera: behind the vehicle on the sea side and a little to the right, so W pushes
    // it into the screen and D slides it right. Horizon stays level so tilt reads against it.
    // Belly-first, swing a little wider so Starship's profile and flaps read; on final
    // approach climb above the arms so the gap between them opens up like a "U".
    const belly = v.kind === 'ship' && !v.flipped;
    const nearT = smoothstep(300, 90, horiz) * smoothstep(420, 120, hPins);
    const bellyK = this._bellyK = lerp(this._bellyK ?? (belly ? 1 : 0), belly ? 1 : 0, 1 - Math.exp(-dt * 0.8));
    const dist = lerp(H * 2.0 + 36, H * 1.55 + 34, nearT);
    const az = lerp(26 + 12 * bellyK, 24, nearT) * DEG;
    const el = lerp(13 - 6 * bellyK, 30, nearT) * DEG;
    const want = V(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)).multiplyScalar(dist);
    if (!this.cam.offset || switched) this.cam.offset = want.clone();
    this.cam.offset.lerp(want, 1 - Math.exp(-dt * 3));
    const pos = center.clone().add(this.cam.offset);
    pos.y = Math.max(pos.y, 4);
    this.camera.position.copy(pos);
    const look = center.clone().lerp(V(catchPt.x, catchPt.y - 2, catchPt.z), 0.5 * nearT);
    this.camera.lookAt(look);
    const fitFov = (2 * Math.atan((H * 0.72) / dist)) / DEG;
    this._setFov(Math.max(40 + 6 * nearT, fitFov), switched ? 1 : 1 - Math.exp(-dt * 4));
    return shadow;
  }

  // Snap the shadow focus to the shadow-map texel grid so shadows don't shimmer as it moves.
  _snapShadow(focus, span) {
    const f = tmpA.set(focus.x, focus.y, focus.z);
    const fwd = tmpB.copy(SUN_DIR).negate();
    const right = V().crossVectors(fwd, UP).normalize();
    const up = V().crossVectors(right, fwd).normalize();
    const texel = (2 * span) / 2048;
    const pr = f.dot(right), pu = f.dot(up);
    f.addScaledVector(right, Math.round(pr / texel) * texel - pr);
    f.addScaledVector(up, Math.round(pu / texel) * texel - pu);
  }

  // ---------------------------------------------------------------- effects

  _flightEffects(model, v, dt, game) {
    const ax = bodyAxis(v);
    const H = v.spec.height;
    const sp = Math.hypot(v.vel.x, v.vel.y, v.vel.z);
    const vh = model.heat.uHeat.value;
    const warp = game.timeWarp || 1;
    // plasma wake streaming off the windward side
    if (vh > 0.08) {
      this.emitAcc.wake += dt * 160 * vh;
      const n = model.kind === 'ship' ? ax : null;
      while (this.emitAcc.wake > 1) {
        this.emitAcc.wake -= 1;
        const d = model.kind === 'ship' ? Math.random() * H : Math.random() * 8;
        const fx = v.vel.x / sp, fy = v.vel.y / sp, fz = v.vel.z / sp;
        const off = model.kind === 'ship' ? 4.6 : 4.8;
        const lat = (Math.random() - 0.5) * 2;
        // windward point: along the axis, pushed toward the flow
        const px = v.pos.x + ax.x * d + fx * off + lat * (n ? 0 : 1), py = v.pos.y + ax.y * d + fy * off, pz = v.pos.z + ax.z * d + fz * off + lat * 2;
        this.fire.emit({
          x: px, y: py, z: pz, vx: -fx * 20 + (Math.random() - 0.5) * 10, vy: -fy * 20 + (Math.random() - 0.5) * 10, vz: -fz * 20 + (Math.random() - 0.5) * 10,
          s0: 5, s1: 16, max: 0.35 / Math.sqrt(warp) + Math.random() * 0.25, drag: 0.5, a: 0.55 * vh, r: 1, g: 0.42, b: 0.14, cool: 1.3,
        });
      }
    }
    // Starship flip: cold-gas thruster puffs from the nose
    if (model.kind === 'ship' && !v.flipped && (v.flipping || v.flipAutoActive) && Math.random() < dt * 16) {
      const side = Math.random() < 0.5 ? 1 : -1;
      const d = H - 5;
      this.smoke.emit({
        x: v.pos.x + ax.x * d, y: v.pos.y + ax.y * d, z: v.pos.z + ax.z * d + side * 4.6,
        vx: v.vel.x * 0.9 + (Math.random() - 0.5) * 4, vy: v.vel.y * 0.9 + 4, vz: v.vel.z * 0.9 + side * 24,
        s0: 1.5, s1: 13, max: 1.3, drag: 2.2, a: 0.65, r: 0.95, g: 0.96, b: 1,
      });
    }
    // booster: vents and boil-off trailing from the top
    if (model.kind === 'booster') {
      this.emitAcc.vent += dt * 7;
      while (this.emitAcc.vent > 1) {
        this.emitAcc.vent -= 1;
        const s = Math.random() > 0.5 ? 1 : -1;
        this.smoke.emit({
          x: v.pos.x + ax.x * (H - 1) + s * 2, y: v.pos.y + ax.y * (H - 1), z: v.pos.z + ax.z * (H - 1) + s * 3.5,
          vx: (Math.random() - 0.5) * 4, vy: 2, vz: s * 5,
          s0: 2, s1: 14, max: 2.5, drag: 0.4, a: 0.5, r: 0.95, g: 0.96, b: 0.98, ground: 0.5,
        });
      }
    }
  }

  // After a catch: venting from the upper hull as the vehicle safes itself.
  _caughtEffects(v, dt) {
    this.catchFxT += dt;
    const rate = Math.max(0, 1 - this.catchFxT / 8) * 16;
    this.emitAcc.vent += dt * rate;
    const ax = bodyAxis(v);
    while (this.emitAcc.vent > 1) {
      this.emitAcc.vent -= 1;
      const d = v.spec.height * (0.6 + Math.random() * 0.32);
      const a = Math.random() < 0.5 ? 0.5 : 0.5 + Math.PI;
      this.smoke.emit({
        x: v.pos.x + ax.x * d + Math.cos(a) * v.spec.radius, y: v.pos.y + ax.y * d, z: v.pos.z + Math.sin(a) * v.spec.radius,
        vx: Math.cos(a) * 9, vy: 2 + Math.random() * 3, vz: Math.sin(a) * 9,
        s0: 2, s1: 9 + Math.random() * 6, max: 2.2 + Math.random() * 1.5, drag: 1.0, a: 0.42, r: 0.96, g: 0.97, b: 1, lift: 1.2,
      });
    }
  }

  // Engine rumble when the camera is close, plus the jolt of a catch.
  _cameraShake(game, dt) {
    this.shake = Math.max(0, this.shake - dt * 1.5);
    let rumble = 0;
    const v = game.vehicle;
    if (!game.intro && v && v.lit) {
      const d = this.camera.position.distanceTo(tmpV.set(v.pos.x, v.pos.y, v.pos.z));
      rumble = v.throttle * Math.max(0, 1 - d / 350) * 0.2;
    }
    const amp = (rumble + this.shake * this.shake) * 0.0035;
    if (amp <= 0) return;
    const t = this.time;
    this.camera.rotateX(Math.sin(t * 37.1) * amp + Math.sin(t * 23.3) * amp * 0.6);
    this.camera.rotateY(Math.sin(t * 29.7 + 1) * amp);
  }

  _groundEffects(v, dt) {
    if (!v.lit) return;
    const alt = v.pos.y;
    const plumeReach = 18 + 55 * v.throttle;
    const overMount = Math.hypot(v.pos.x, v.pos.z) < TOWER.mount.radius + 5;
    const gy = overMount ? TOWER.mount.height : 0.5;
    const gap = alt - gy;
    if (gap > plumeReach + 40) return;
    const k = v.throttle * clamp(1 - (gap - plumeReach * 0.5) / (plumeReach + 40), 0, 1);
    this.emitAcc.ground += dt * 120 * k;
    while (this.emitAcc.ground > 1) {
      this.emitAcc.ground -= 1;
      const a = Math.random() * Math.PI * 2;
      const sp = 22 + Math.random() * 34;
      const r0 = overMount ? TOWER.mount.radius - 2 : 4;
      this.smoke.emit({
        x: v.pos.x + Math.cos(a) * r0, y: gy + 1, z: v.pos.z + Math.sin(a) * r0,
        vx: Math.cos(a) * sp, vy: overMount ? -3 + Math.random() * 6 : 2 + Math.random() * 6, vz: Math.sin(a) * sp,
        s0: 6, s1: 36 + Math.random() * 26, max: 4 + Math.random() * 3, drag: 0.85, a: 0.45, lift: 1.4,
        r: 0.80, g: 0.76, b: 0.70, ground: 0.5,
      });
    }
  }

  _launchSmoke(intro, dt) {
    this.emitAcc.launch += dt * 170 * intro.smoke;
    const sunK = 0.9;
    while (this.emitAcc.launch > 1) {
      this.emitAcc.launch -= 1;
      const a = Math.random() * Math.PI * 2;
      const sp = 22 + Math.random() * 40;
      const steam = Math.random() > 0.4;
      this.smoke.emit({
        x: Math.cos(a) * 9, y: 2 + Math.random() * 8, z: Math.sin(a) * 9,
        vx: Math.cos(a) * sp, vy: 2 + Math.random() * 12, vz: Math.sin(a) * sp,
        s0: 10, s1: 45 + Math.random() * 40, max: 6 + Math.random() * 4, drag: 0.7, a: steam ? 0.42 : 0.34,
        r: (steam ? 0.97 : 0.86) * sunK, g: (steam ? 0.97 : 0.82) * sunK, b: (steam ? 0.98 : 0.76) * sunK, lift: 2.5,
      });
    }
    // bright exhaust spill under the mount while the engines are at full thrust
    if (intro.booster.lit && intro.booster.pos.y < 120) {
      for (let i = 0; i < 4; i++) {
        const a = Math.random() * Math.PI * 2;
        this.fire.emit({ x: Math.cos(a) * 6, y: 3, z: Math.sin(a) * 6, vx: Math.cos(a) * 70, vy: 4, vz: Math.sin(a) * 70, s0: 8, s1: 26, max: 0.5, drag: 1.5, a: 0.5, r: 1, g: 0.6, b: 0.3, cool: 1.2 });
      }
    }
  }

  _stagingFlash(intro, dt) {
    const s = intro.ship, b = intro.booster;
    const p = { x: (s.pos.x + b.pos.x - Math.sin(b.theta) * 71) / 2, y: (s.pos.y + b.pos.y + Math.cos(b.theta) * 71) / 2, z: 0 };
    const n = Math.ceil(10 * intro.flash);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      this.fire.emit({
        x: p.x, y: p.y, z: p.z,
        vx: Math.cos(a) * 70, vy: (Math.random() - 0.5) * 30, vz: Math.sin(a) * 70,
        s0: 8, s1: 36, max: 0.9, drag: 1.2, a: intro.flash, r: 1, g: 0.6, b: 0.28, cool: 1,
      });
    }
    for (let i = 0; i < 3; i++) {
      const a = Math.random() * Math.PI * 2;
      this.smoke.emit({ x: p.x, y: p.y, z: p.z, vx: Math.cos(a) * 30, vy: (Math.random() - 0.5) * 12, vz: Math.sin(a) * 30, s0: 8, s1: 45, max: 4, drag: 0.6, a: 0.35 * intro.flash, r: 0.9, g: 0.88, b: 0.85 });
    }
  }

  _catchContact(model, v, game) {
    flashCatch(this.catchGuide);
    this.shake = Math.max(this.shake, 1.0);
    this.catchFxT = 0;
    model.root.updateMatrixWorld();
    for (const s of [1, -1]) {
      const w = V(0, v.spec.pinOffset, s * (v.spec.radius + TOWER.pinReach * 0.5)).applyMatrix4(model.root.matrixWorld);
      for (let i = 0; i < 26; i++) {
        const a = Math.random() * Math.PI * 2;
        const sp = 6 + Math.random() * 16;
        this.fire.emit({ x: w.x, y: w.y + 0.1, z: w.z, vx: Math.cos(a) * sp, vy: 2 + Math.random() * 8, vz: Math.sin(a) * sp, s0: 0.5, s1: 0.2, max: 0.35 + Math.random() * 0.4, drag: 1.5, a: 1, r: 1, g: 0.8, b: 0.45, lift: -14 });
      }
      for (let i = 0; i < 6; i++) {
        this.smoke.emit({ x: w.x + (Math.random() - 0.5) * 2, y: w.y, z: w.z + (Math.random() - 0.5) * 2, vx: (Math.random() - 0.5) * 3, vy: 1 + Math.random() * 2, vz: s * (1 + Math.random() * 2), s0: 1.5, s1: 6, max: 2.2, drag: 0.8, a: 0.45, r: 0.75, g: 0.73, b: 0.7 });
      }
    }
    void game;
  }

  _explode(v) {
    const ax = bodyAxis(v);
    const c = { x: v.pos.x + ax.x * v.spec.height * 0.4, y: Math.max(3, v.pos.y + ax.y * v.spec.height * 0.4), z: v.pos.z + ax.z * v.spec.height * 0.4 };
    for (let i = 0; i < 420; i++) {
      const a = Math.random() * Math.PI * 2, b = Math.acos(Math.random() * 2 - 1);
      const sp = 20 + Math.random() * 80;
      this.fire.emit({
        x: c.x, y: c.y, z: c.z,
        vx: Math.sin(b) * Math.cos(a) * sp, vy: Math.abs(Math.cos(b)) * sp * 0.8, vz: Math.sin(b) * Math.sin(a) * sp,
        s0: 12, s1: 48 + Math.random() * 34, max: 1.2 + Math.random() * 1.8, drag: 1.4, a: 1, r: 1, g: 0.55 + Math.random() * 0.25, b: 0.2, cool: 1.2, lift: 6,
      });
    }
    for (let i = 0; i < 320; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 8 + Math.random() * 30;
      this.smoke.emit({
        x: c.x + (Math.random() - 0.5) * 20, y: c.y + Math.random() * 20, z: c.z + (Math.random() - 0.5) * 20,
        vx: Math.cos(a) * sp, vy: 6 + Math.random() * 20, vz: Math.sin(a) * sp,
        s0: 16, s1: 90 + Math.random() * 60, max: 7 + Math.random() * 7, drag: 0.5, a: 0.8, r: 0.2, g: 0.19, b: 0.18, lift: 3,
      });
    }
  }
}
