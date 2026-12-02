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
import { updatePlume, ParticleField, plumeMaterial } from './effects.js';
import { createPost } from './post.js';
import { Lensflare, LensflareElement } from 'three/examples/jsm/objects/Lensflare.js';

const tmpV = new THREE.Vector3();
const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export class GameRenderer {
  constructor(canvas, { mobile = false } = {}) {
    this.mobile = mobile;
    const r = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 0.78;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer = r;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(45, 1, 1, 420000);
    this.env = buildEnvironment(this.scene, r, { mobile });
    this.site = buildSite(this.scene);
    this.booster = buildBooster();
    this.ship = buildShip();
    this.scene.add(this.booster.root, this.ship.root);
    this.smoke = new ParticleField(1600);
    this.fire = new ParticleField(700, { additive: true });
    this.scene.add(this.smoke.points, this.fire.points);
    this.vapor = new ParticleField(500);
    this.scene.add(this.vapor.points);
    this.time = 0;
    this.cam = { offset: null, fov: 45, mode: null };
    this.explodedFor = null;
    this.acc = { ground: 0, launch: 0, plasma: 0, vent: 0 };
    this.shake = 0;
    this.prevTowerStatus = null;
    this.catchFxT = 99;
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, mobile ? 1.5 : 2);
    this.maxPixelRatio = this.pixelRatio;
    this.frameTimes = [];
    this._buildPlasma();
    this._buildGuide();
    this._buildFlare();
    this.post = createPost(r, this.scene, this.camera, { mobile });
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    const w = window.innerWidth || 800, h = window.innerHeight || 600;
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(w, h, false);
    if (this.post) this.post.setSize(w, h, this.pixelRatio);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  // Lower the render resolution if frames are slow (and raise it back when there is headroom).
  _adapt(dt) {
    if (dt <= 0 || dt > 0.25) return;
    const ft = this.frameTimes;
    ft.push(dt);
    if (ft.length < 90) return;
    const avg = ft.reduce((a, b) => a + b, 0) / ft.length;
    ft.length = 0;
    let pr = this.pixelRatio;
    if (avg > 1 / 40) pr = Math.max(0.6, pr * 0.8);
    else if (avg < 1 / 58 && pr < this.maxPixelRatio) pr = Math.min(this.maxPixelRatio, pr * 1.15);
    if (Math.abs(pr - this.pixelRatio) > 0.01) { this.pixelRatio = pr; this.resize(); }
  }

  _buildPlasma() {
    // Ionised wake trailing behind a vehicle during reentry (world space, along -velocity).
    const geo = new THREE.CylinderGeometry(1, 0.15, 1, 32, 1, true);
    geo.translate(0, -0.5, 0);
    this.plasma = new THREE.Mesh(geo, plumeMaterial(0xffd6c0, 0xff4f7a, 1.1));
    this.plasma.frustumCulled = false;
    this.plasma.visible = false;
    this.scene.add(this.plasma);
  }

  _buildGuide() {
    // In-world catch guide for the final approach: catch window between the arms,
    // a drop line from the pins and a ring where they would meet the arm tops.
    const g = new THREE.Group();
    const winMat = new THREE.LineBasicMaterial({ color: 0xf2c230, transparent: true, opacity: 0.9, depthTest: false });
    const x0 = TOWER.catchX - TOWER.catchXTol, x1 = TOWER.catchX + TOWER.catchXTol, z = TOWER.catchZTol;
    const winGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(x0, 0, -z), new THREE.Vector3(x1, 0, -z), new THREE.Vector3(x1, 0, z), new THREE.Vector3(x0, 0, z), new THREE.Vector3(x0, 0, -z),
    ]);
    this.guideWindow = new THREE.Line(winGeo, winMat);
    this.guideWindow.renderOrder = 10;
    g.add(this.guideWindow);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthTest: false });
    this.guideRing = new THREE.Mesh(new THREE.RingGeometry(0.75, 1.15, 40), ringMat);
    this.guideRing.rotation.x = -Math.PI / 2;
    this.guideRing.renderOrder = 11;
    g.add(this.guideRing);
    const lineGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, -1, 0)]);
    this.guideLine = new THREE.Line(lineGeo, new THREE.LineDashedMaterial({ color: 0xffffff, dashSize: 1.2, gapSize: 0.8, transparent: true, opacity: 0.8, depthTest: false }));
    this.guideLine.computeLineDistances();
    this.guideLine.renderOrder = 11;
    this.scene.add(this.guideLine);
    this.guide = g;
    g.visible = false;
    this.scene.add(g);
  }

  _buildFlare() {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const x = c.getContext('2d');
    const grd = x.createRadialGradient(64, 64, 0, 64, 64, 64);
    grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(0.2, 'rgba(255,240,220,0.6)'); grd.addColorStop(1, 'rgba(255,220,180,0)');
    x.fillStyle = grd; x.fillRect(0, 0, 128, 128);
    const main = new THREE.CanvasTexture(c);
    const c2 = document.createElement('canvas');
    c2.width = c2.height = 64;
    const y = c2.getContext('2d');
    y.strokeStyle = 'rgba(200,220,255,0.5)'; y.lineWidth = 3; y.beginPath(); y.arc(32, 32, 26, 0, Math.PI * 2); y.stroke();
    const ring = new THREE.CanvasTexture(c2);
    const flare = new Lensflare();
    flare.addElement(new LensflareElement(main, 380, 0, new THREE.Color(0xfff4e0)));
    flare.addElement(new LensflareElement(ring, 60, 0.45, new THREE.Color(0x8fb7ff)));
    flare.addElement(new LensflareElement(ring, 110, 0.7, new THREE.Color(0xffc68f)));
    flare.addElement(new LensflareElement(main, 40, 0.9, new THREE.Color(0x9fd0ff)));
    this.flare = flare;
    this.flareAnchor = new THREE.Object3D();
    this.flareAnchor.add(flare);
    this.scene.add(this.flareAnchor);
  }

  _updateGuide(game, show) {
    const v = game.vehicle;
    if (!show || !v || v.caught || v.destroyed) { this.guide.visible = false; this.guideLine.visible = false; this._railGlow(0); return; }
    const pp = pinPoint(v);
    const top = game.tower.top;
    const h = pp.y - top;
    const horiz = Math.hypot(pp.x - TOWER.catchX, pp.z);
    const k = smoothstep(170, 90, h) * smoothstep(160, 70, horiz);
    if (k <= 0.01 || h < -1) { this.guide.visible = false; this.guideLine.visible = false; this._railGlow(0); return; }
    const inside = Math.abs(pp.x - TOWER.catchX) <= TOWER.catchXTol && Math.abs(pp.z) <= TOWER.catchZTol;
    this.guide.visible = true;
    this.guide.position.set(0, top + 0.35, 0);
    this.guideRing.position.set(pp.x, 0.02, pp.z);
    this.guideRing.material.color.set(inside ? 0x5fdc8f : 0xffb547);
    this.guideRing.material.opacity = 0.9 * k;
    this.guideWindow.material.color.set(inside ? 0x5fdc8f : 0xf2c230);
    this.guideWindow.material.opacity = 0.9 * k;
    this.guideLine.visible = h > 0.5;
    this.guideLine.position.set(pp.x, pp.y, pp.z);
    this.guideLine.scale.set(1, Math.max(0.01, h), 1);
    this.guideLine.material.scale = Math.max(0.01, h);
    this.guideLine.material.opacity = 0.75 * k;
    this.guideLine.material.color.set(inside ? 0x5fdc8f : 0xffffff);
    this._railGlow(inside ? k : 0);
  }

  _railGlow(k) {
    for (const m of this.site.railMats) m.emissive.setRGB(0.16 + 0.1 * k, 0.12 + 0.55 * k, 0.0 + 0.2 * k);
  }

  render(game, view, dt) {
    this.time += dt;
    const t = this.time;
    this._adapt(dt);
    updateSite(this.site, game.tower, t);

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
      this.plasma.visible = false;
      this._updateGuide(game, false);
    } else {
      const v = game.vehicle;
      const active = v.kind === 'booster' ? this.booster : this.ship;
      const other = v.kind === 'booster' ? this.ship : this.booster;
      other.root.visible = false;
      active.root.visible = !v.destroyed;
      this._poseFrom(active, v, airDensity(v.pos.y), t);
      if (v.destroyed && this.explodedFor !== v) { this.explodedFor = v; this._explode(v); }
      if (!v.destroyed) this._groundEffects(v, dt);
      this._plasmaFor(v, t, dt);
      this._catchEffects(game, v, dt);
      if (v.kind === 'ship' && !v.flipped && (v.flipping || v.flipAutoActive) && !v.destroyed) this._rcsPuffs(v, dt);
      focus = this._flightCamera(game, view, dt);
      this._updateGuide(game, game.phase === 'flight');
      this._cameraShake(v, dt);
    }
    this.smoke.update(dt);
    this.fire.update(dt);
    this.vapor.update(dt);
    this.flareAnchor.position.copy(this.camera.position).addScaledVector(this.env.sunDir, 20000);
    updateEnvironment(this.env, focus, t, this.camera.position.y);
    // Keep depth precision where the action is.
    const nd = this.camera.position.distanceTo(tmpV.set(focus.x, focus.y, focus.z));
    this.camera.near = Math.min(20, Math.max(0.6, nd * 0.004));
    this.camera.updateProjectionMatrix();
    this.post.render(t, dt);
  }

  _plasmaFor(v, t, dt) {
    const heat = v.destroyed ? 0 : v.heat;
    if (heat < 0.02) { this.plasma.visible = false; return; }
    const sp = Math.hypot(v.vel.x, v.vel.y, v.vel.z);
    const dir = new THREE.Vector3(v.vel.x, v.vel.y, v.vel.z).divideScalar(Math.max(1, sp));
    const ax = bodyAxis(v);
    const H = v.spec.height;
    const c = new THREE.Vector3(v.pos.x + ax.x * H * 0.5, v.pos.y + ax.y * H * 0.5, v.pos.z + ax.z * H * 0.5);
    // Leading face of the vehicle is where the shock sits; the wake streams behind it.
    this.plasma.visible = true;
    this.plasma.position.copy(c).addScaledVector(dir, H * 0.25);
    this.plasma.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().negate());
    const width = v.kind === 'ship' && !v.flipped ? H * 0.62 : 9;
    this.plasma.scale.set(width, 60 + 260 * heat, width);
    this.plasma.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0));
    const u = this.plasma.material.uniforms;
    u.uTime.value = t;
    u.uIntensity.value = 1.1 * heat;
    u.uDiamonds.value = 0;
    // Sparks shed from the heat shield
    this.acc.plasma += dt * 60 * heat;
    while (this.acc.plasma > 1) {
      this.acc.plasma -= 1;
      const j = () => (Math.random() - 0.5) * width;
      this.fire.emit({
        x: c.x + j(), y: c.y + j() * 0.6, z: c.z + j(),
        vx: v.vel.x * 0.6, vy: v.vel.y * 0.6, vz: v.vel.z * 0.6,
        s0: 3, s1: 9, max: 0.6 + Math.random() * 0.6, drag: 2.5, a: 0.6 * heat, r: 1, g: 0.55, b: 0.35,
      });
    }
  }

  _rcsPuffs(v, dt) {
    if (Math.random() > dt * 18) return;
    const ax = bodyAxis(v);
    const nose = { x: v.pos.x + ax.x * (v.spec.height - 4), y: v.pos.y + ax.y * (v.spec.height - 4), z: v.pos.z + ax.z * (v.spec.height - 4) };
    const side = Math.random() < 0.5 ? 1 : -1;
    this.vapor.emit({
      x: nose.x, y: nose.y, z: nose.z + side * 5,
      vx: v.vel.x + (Math.random() - 0.5) * 6, vy: v.vel.y + 6, vz: v.vel.z + side * 22,
      s0: 2, s1: 14, max: 1.4, drag: 2.2, a: 0.7, r: 0.95, g: 0.96, b: 1,
    });
  }

  // Sparks at the pins, a jolt, then venting clouds once the arms have the vehicle.
  _catchEffects(game, v, dt) {
    const status = game.tower.status;
    if (status === 'caught' && this.prevTowerStatus !== 'caught' && v.caught) {
      this.catchFxT = 0;
      this.shake = Math.max(this.shake, 1.2);
      const top = game.tower.top;
      for (const s of [1, -1]) {
        for (let i = 0; i < 70; i++) {
          const a = Math.random() * Math.PI * 2;
          const sp = 6 + Math.random() * 18;
          this.fire.emit({
            x: TOWER.catchX + (Math.random() - 0.5) * 3, y: top + 0.3, z: s * (v.spec.radius + 0.8),
            vx: Math.cos(a) * sp, vy: Math.random() * 10, vz: Math.sin(a) * sp * 0.5 + s * 4,
            s0: 0.8, s1: 1.6, max: 0.5 + Math.random() * 0.7, drag: 0.6, a: 1, r: 1, g: 0.75, b: 0.4, lift: -14,
          });
        }
        for (let i = 0; i < 12; i++) {
          this.vapor.emit({
            x: TOWER.catchX, y: top, z: s * (v.spec.radius + 1),
            vx: (Math.random() - 0.5) * 6, vy: Math.random() * 3, vz: s * (3 + Math.random() * 5),
            s0: 3, s1: 12, max: 2.5, drag: 1.0, a: 0.5, r: 0.8, g: 0.78, b: 0.74,
          });
        }
      }
    }
    this.prevTowerStatus = status;
    if (v.caught) {
      this.catchFxT += dt;
      // Venting after engine shutdown: white plumes from the upper hull
      const rate = Math.max(0, 1 - this.catchFxT / 9) * 30;
      this.acc.vent += dt * rate;
      const ax = bodyAxis(v);
      while (this.acc.vent > 1) {
        this.acc.vent -= 1;
        const d = v.spec.height * (0.55 + Math.random() * 0.35);
        const a = Math.random() < 0.5 ? 0.6 : 0.6 + Math.PI;
        this.vapor.emit({
          x: v.pos.x + ax.x * d + Math.cos(a) * v.spec.radius, y: v.pos.y + ax.y * d, z: v.pos.z + Math.sin(a) * v.spec.radius,
          vx: Math.cos(a) * 9, vy: 2 + Math.random() * 3, vz: Math.sin(a) * 9,
          s0: 3, s1: 20 + Math.random() * 10, max: 3 + Math.random() * 2, drag: 0.8, a: 0.55, r: 0.96, g: 0.97, b: 1, lift: 1.5,
        });
      }
    }
  }

  _cameraShake(v, dt) {
    // Engine rumble when close, plus the jolt of a catch.
    const d = this.camera.position.distanceTo(tmpV.set(v.pos.x, v.pos.y, v.pos.z));
    const rumble = v.lit ? v.throttle * Math.max(0, 1 - d / 400) * 0.25 : 0;
    this.shake = Math.max(0, this.shake - dt * 1.4);
    const amp = (rumble + this.shake * this.shake) * 0.004;
    if (amp <= 0) return;
    const t = this.time;
    this.camera.rotateX(Math.sin(t * 37.1) * amp + Math.sin(t * 23.3) * amp * 0.6);
    this.camera.rotateY(Math.sin(t * 29.7 + 1) * amp);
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
      const cp = new THREE.Vector3(TOWER.faceX + 3, TOWER.height + 20, 7);
      this.camera.position.copy(cp);
      const dist = cp.distanceTo(tmpV.set(center.x, center.y, center.z));
      // Far away: long lens that keeps the vehicle a readable size.
      const farFov = THREE.MathUtils.radToDeg(2 * Math.atan((H * 1.6) / Math.max(1, dist)));
      // Final approach: frame the vehicle together with both arms and the catch rails.
      const near = smoothstep(210, 90, hPins) * smoothstep(280, 110, horiz);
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
    this.acc.ground += dt * 140 * k;
    while (this.acc.ground > 1) {
      this.acc.ground -= 1;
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
    this.acc.launch += dt * 160 * intro.smoke;
    while (this.acc.launch > 1) {
      this.acc.launch -= 1;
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
