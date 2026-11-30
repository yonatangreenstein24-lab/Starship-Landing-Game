// Rendering entry point. GameRenderer.render(game, view, dt) reads everything it
// draws from the game object: vehicle pose (pos/theta/phi), grid-fin and flap
// angles, engine state (lit/throttle/gimbal), heat, and tower arm state
// (top/angle/dip). It never writes to game state.
import * as THREE from 'three';
import { TOWER, VEHICLES, airDensity } from '../sim/constants.js';
import { bodyAxis, pinPoint, pinHeight } from '../sim/vehicle.js';
import { buildEnvironment, updateEnvironment } from './environment.js';
import { buildSite, updateSite } from './site.js';
import { buildBooster, buildShip, applyPose, applyControls } from './vehicles.js';
import { updatePlume, ParticleField } from './effects.js';

const tmpV = new THREE.Vector3();
const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export class GameRenderer {
  constructor(canvas) {
    const r = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 0.92;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer = r;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(45, 1, 1, 420000);
    this.env = buildEnvironment(this.scene, r);
    this.site = buildSite(this.scene);
    this.booster = buildBooster();
    this.ship = buildShip();
    this.scene.add(this.booster.root, this.ship.root);
    this.smoke = new ParticleField(1600);
    this.fire = new ParticleField(700, { additive: true });
    this.scene.add(this.smoke.points, this.fire.points);
    this.time = 0;
    this.cam = { offset: null, fov: 45, mode: null };
    this.explodedFor = null;
    this.emitAcc = 0;
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    const w = window.innerWidth || 800, h = window.innerHeight || 600;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  render(game, view, dt) {
    this.time += dt;
    const t = this.time;
    updateSite(this.site, game.tower);

    let focus;
    const intro = game.intro;
    if (intro) {
      this._poseFrom(this.booster, intro.booster, 1, t);
      this._poseFrom(this.ship, intro.ship, 1, t);
      this.booster.root.visible = this.ship.root.visible = true;
      if (intro.smoke > 0) this._launchSmoke(intro, dt);
      if (intro.flash > 0) this._stagingFlash(intro, dt);
      const c = intro.camera;
      this.camera.position.set(c.pos.x, c.pos.y, c.pos.z);
      this.camera.lookAt(c.target.x, c.target.y, c.target.z);
      this._setFov(c.fov, 1);
      this.cam.offset = null;
      focus = c.target;
    } else {
      const v = game.vehicle;
      const active = v.kind === 'booster' ? this.booster : this.ship;
      const other = v.kind === 'booster' ? this.ship : this.booster;
      other.root.visible = false;
      active.root.visible = !v.destroyed;
      this._poseFrom(active, v, airDensity(v.pos.y), t);
      if (v.destroyed && this.explodedFor !== v) { this.explodedFor = v; this._explode(v); }
      if (!v.destroyed) this._groundEffects(v, dt);
      focus = this._flightCamera(game, view, dt);
    }
    this.smoke.update(dt);
    this.fire.update(dt);
    updateEnvironment(this.env, focus, t, this.camera.position.y);
    // Keep depth precision where the action is.
    const nd = this.camera.position.distanceTo(tmpV.set(focus.x, focus.y, focus.z));
    this.camera.near = Math.min(20, Math.max(0.6, nd * 0.004));
    this.camera.updateProjectionMatrix();
    this.renderer.render(this.scene, this.camera);
  }

  _poseFrom(model, src, density, t) {
    applyPose(model, src.pos, src.theta, src.phi);
    applyControls(model, src);
    updatePlume(model.plume, src.throttle, src.lit, density, t, model.kind === 'ship' ? 0.8 : 1);
    if (src.gimbal) model.plume.rotation.set(src.gimbal.z * 0.5, 0, -src.gimbal.x * 0.5);
    model.light.intensity = src.lit ? 2500 * src.throttle : 0;
    model.glow.material.uniforms.uIntensity.value = (src.heat || 0) * 1.3;
    model.glow.material.uniforms.uTime.value = t;
    model.glow.visible = (src.heat || 0) > 0.01;
  }

  _setFov(f, k) {
    this.cam.fov += (f - this.cam.fov) * k;
    this.camera.fov = this.cam.fov;
  }

  _flightCamera(game, view, dt) {
    const v = game.vehicle;
    const ax = bodyAxis(v);
    const H = v.spec.height;
    const center = { x: v.pos.x + ax.x * H * 0.5, y: v.pos.y + ax.y * H * 0.5, z: v.pos.z + ax.z * H * 0.5 };
    const catchPt = { x: TOWER.catchX, y: game.tower.top, z: 0 };
    const pp = pinPoint(v);
    const dCatch = Math.hypot(pp.x - catchPt.x, pp.y - catchPt.y, pp.z - catchPt.z);
    const switched = this.cam.mode !== view.camera;
    this.cam.mode = view.camera;

    if (game.phase === 'interlude') {
      const a = t0(this.time) * 0.05;
      this.camera.position.set(TOWER.catchX + Math.cos(a) * 260, 60, Math.sin(a) * 260 + 40);
      this.camera.lookAt(-6, 80, 0);
      this._setFov(40, 1);
      return { x: 0, y: 60, z: 0 };
    }

    const horiz = Math.hypot(pp.x - catchPt.x, pp.z);
    const hPins = pp.y - catchPt.y;
    if (view.camera === 'tower') {
      // Webcast-style camera on a boom at the top of the tower, looking out over the arms.
      const cp = new THREE.Vector3(TOWER.faceX - 1, TOWER.height + 14, 7);
      this.camera.position.copy(cp);
      const dist = cp.distanceTo(tmpV.set(center.x, center.y, center.z));
      // Far away: long lens that keeps the vehicle a readable size.
      const farFov = THREE.MathUtils.radToDeg(2 * Math.atan((H * 1.6) / Math.max(1, dist)));
      // Final approach: frame the vehicle together with both arms and the catch rails.
      const near = smoothstep(150, 70, hPins) * smoothstep(260, 110, horiz);
      const look = new THREE.Vector3(center.x, center.y, center.z);
      let nearFov = farFov;
      if (near > 0) {
        const tipX = TOWER.faceX + TOWER.armLength;
        const pts = [
          new THREE.Vector3(v.pos.x, v.pos.y, v.pos.z),
          new THREE.Vector3(v.pos.x + ax.x * H, v.pos.y + ax.y * H, v.pos.z + ax.z * H),
          new THREE.Vector3(tipX, game.tower.top - 4, 9),
          new THREE.Vector3(tipX, game.tower.top - 4, -9),
          new THREE.Vector3(TOWER.faceX + 4, game.tower.top - 4, 0),
        ];
        const ctr = new THREE.Vector3();
        pts.forEach((p) => ctr.add(p));
        ctr.multiplyScalar(1 / pts.length);
        const dir = ctr.clone().sub(cp).normalize();
        let maxA = 0;
        for (const p of pts) maxA = Math.max(maxA, dir.angleTo(p.clone().sub(cp).normalize()));
        nearFov = THREE.MathUtils.radToDeg(maxA * 2) * 1.12 + 4;
        look.lerp(ctr, near);
      }
      const fov = THREE.MathUtils.clamp(farFov * (1 - near) + nearFov * near, 1.2, 88);
      this.camera.lookAt(look);
      this._setFov(fov, switched ? 1 : 1 - Math.exp(-dt * 4));
      return near > 0.5 ? catchPt : center;
    }

    // Follow camera: behind the vehicle on the sea side, so W pushes it into the screen.
    // In the final approach it drops toward arm height so the gap stays in view.
    const nearT = smoothstep(260, 80, horiz) * smoothstep(400, 120, hPins);
    const dist = (H * 1.9 + 30) * (1 - 0.15 * nearT);
    const dir = new THREE.Vector3(1, 0.24, 0.36).normalize();
    const want = dir.multiplyScalar(dist);
    // target height for the camera during the final approach: a little above the arms
    const lowY = (game.tower.top + 18) - center.y;
    want.y = want.y * (1 - nearT) + Math.min(want.y, lowY) * nearT;
    if (!this.cam.offset || switched) this.cam.offset = want.clone();
    this.cam.offset.lerp(want, 1 - Math.exp(-dt * 2.5));
    const pos = new THREE.Vector3(center.x, center.y, center.z).add(this.cam.offset);
    pos.y = Math.max(pos.y, 4);
    this.camera.position.copy(pos);
    const look = new THREE.Vector3(center.x, center.y, center.z);
    look.lerp(new THREE.Vector3(catchPt.x, catchPt.y - 6, catchPt.z), 0.45 * nearT);
    this.camera.lookAt(look);
    this._setFov(42 + 8 * nearT, switched ? 1 : 1 - Math.exp(-dt * 4));
    return center;
  }

  _groundEffects(v, dt) {
    if (!v.lit) return;
    const alt = v.pos.y;
    if (alt > 170) return;
    const k = v.throttle * (1 - alt / 170);
    this.emitAcc += dt * 140 * k;
    while (this.emitAcc > 1) {
      this.emitAcc -= 1;
      const a = Math.random() * Math.PI * 2;
      const sp = 25 + Math.random() * 30;
      // Over the launch mount the exhaust spills off the table; elsewhere it hits the ground.
      const gy = Math.hypot(v.pos.x, v.pos.z) < TOWER.mount.radius + 4 ? TOWER.mount.height : 1;
      this.smoke.emit({
        x: v.pos.x + Math.cos(a) * 4, y: gy + 1, z: v.pos.z + Math.sin(a) * 4,
        vx: Math.cos(a) * sp, vy: 2 + Math.random() * 5, vz: Math.sin(a) * sp,
        s0: 6, s1: 34 + Math.random() * 20, max: 4 + Math.random() * 3, drag: 0.9, a: 0.5,
        r: 0.82, g: 0.79, b: 0.74, lift: 1.5,
      });
    }
  }

  _launchSmoke(intro, dt) {
    this.emitAcc += dt * 160 * intro.smoke;
    while (this.emitAcc > 1) {
      this.emitAcc -= 1;
      const a = Math.random() * Math.PI * 2;
      const sp = 35 + Math.random() * 45;
      this.smoke.emit({
        x: Math.cos(a) * 8, y: 4 + Math.random() * 8, z: Math.sin(a) * 8,
        vx: Math.cos(a) * sp, vy: 4 + Math.random() * 14, vz: Math.sin(a) * sp,
        s0: 10, s1: 60 + Math.random() * 40, max: 6 + Math.random() * 4, drag: 0.6, a: 0.55,
        r: 0.9, g: 0.88, b: 0.85, lift: 2,
      });
    }
  }

  _stagingFlash(intro, dt) {
    const p = intro.ship.pos;
    for (let i = 0; i < 6; i++) {
      const a = Math.random() * Math.PI * 2;
      this.fire.emit({
        x: p.x, y: p.y, z: p.z,
        vx: Math.cos(a) * 60, vy: (Math.random() - 0.6) * 30, vz: Math.sin(a) * 60,
        s0: 6, s1: 30, max: 0.8, drag: 1.2, a: intro.flash, r: 1, g: 0.6, b: 0.3,
      });
    }
  }

  _explode(v) {
    const ax = bodyAxis(v);
    const c = { x: v.pos.x + ax.x * v.spec.height * 0.4, y: Math.max(3, v.pos.y + ax.y * v.spec.height * 0.4), z: v.pos.z + ax.z * v.spec.height * 0.4 };
    for (let i = 0; i < 260; i++) {
      const a = Math.random() * Math.PI * 2, b = Math.acos(Math.random() * 2 - 1);
      const sp = 20 + Math.random() * 70;
      this.fire.emit({
        x: c.x, y: c.y, z: c.z,
        vx: Math.sin(b) * Math.cos(a) * sp, vy: Math.abs(Math.cos(b)) * sp * 0.8, vz: Math.sin(b) * Math.sin(a) * sp,
        s0: 10, s1: 40 + Math.random() * 30, max: 1.2 + Math.random() * 1.6, drag: 1.4, a: 1, r: 1, g: 0.55 + Math.random() * 0.25, b: 0.2, cool: 1.2, lift: 6,
      });
    }
    for (let i = 0; i < 220; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 8 + Math.random() * 30;
      this.smoke.emit({
        x: c.x + (Math.random() - 0.5) * 20, y: c.y + Math.random() * 20, z: c.z + (Math.random() - 0.5) * 20,
        vx: Math.cos(a) * sp, vy: 6 + Math.random() * 20, vz: Math.sin(a) * sp,
        s0: 16, s1: 80 + Math.random() * 50, max: 7 + Math.random() * 6, drag: 0.5, a: 0.75, r: 0.2, g: 0.19, b: 0.18, lift: 3,
      });
    }
  }
}

function t0(x) { return x; }
