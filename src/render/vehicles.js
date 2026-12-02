// Super Heavy and Starship V3 models. Origin = centre of the engine end; +Y = toward the nose.
// Ship heat shield faces local -X (the belly), flaps sit at local +/-Z.
import * as THREE from 'three';
import { VEHICLES, TOWER } from '../sim/constants.js';
import { steelTextures, tileTextures, gridFinTexture, stripeTexture } from './textures.js';
import { createPlume, glowMaterial } from './effects.js';

const R = 4.5;

function steelMat(rings, seed, tint = 0xffffff) {
  const t = steelTextures(rings, seed);
  return new THREE.MeshStandardMaterial({
    color: new THREE.Color(tint).multiply(new THREE.Color(0xc4c8cc)), map: t.map, roughnessMap: t.rough,
    metalness: 1.0, roughness: 0.34, envMapIntensity: 0.85,
  });
}

function bellGeometry(r0, r1, len) {
  const pts = [];
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    const r = r0 + (r1 - r0) * Math.pow(t, 0.62);
    pts.push(new THREE.Vector2(r, -t * len));
  }
  return new THREE.LatheGeometry(pts, 28);
}

function engineMaterials() {
  return {
    bell: new THREE.MeshStandardMaterial({ color: 0x3a342f, metalness: 0.75, roughness: 0.45, side: THREE.DoubleSide, emissive: 0x000000 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x1d1f21, metalness: 0.4, roughness: 0.7 }),
  };
}

function addPins(group, y, mat) {
  const pins = [];
  for (const s of [1, -1]) {
    const pin = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.9, TOWER.pinReach + 0.4), mat);
    pin.position.set(0, y, s * (R + TOWER.pinReach / 2 - 0.2));
    pin.castShadow = true;
    group.add(pin);
    // wedge brace under the pin
    const brace = new THREE.Mesh(new THREE.BoxGeometry(0.8, 1.6, 0.9), mat);
    brace.position.set(0, y - 1.1, s * (R + 0.3));
    group.add(brace);
    pins.push(pin);
  }
  return pins;
}

// ---------------------------------------------------------------- Super Heavy

export function buildBooster() {
  const spec = VEHICLES.booster;
  const H = spec.height;
  const root = new THREE.Group();
  root.name = 'SuperHeavy';
  const steel = steelMat(40, 7);
  const em = engineMaterials();
  const sootMat = new THREE.MeshStandardMaterial({ color: 0x2c2826, metalness: 0.6, roughness: 0.6 });

  // Aft skirt (darker, heat-stained)
  const skirt = new THREE.Mesh(new THREE.CylinderGeometry(R, R * 1.0, 4.2, 64, 1, true), steelMat(3, 19, 0x8a8178));
  skirt.position.y = 2.1;
  root.add(skirt);
  // Main tanks
  const tankLen = 58.5;
  const tank = new THREE.Mesh(new THREE.CylinderGeometry(R, R, tankLen, 72, 1, true), steel);
  tank.position.y = 4.2 + tankLen / 2;
  root.add(tank);
  // Forward section with grid fins
  const fwd = new THREE.Mesh(new THREE.CylinderGeometry(R, R, 4.6, 64, 1, true), steelMat(3, 33));
  fwd.position.y = 4.2 + tankLen + 2.3;
  root.add(fwd);
  // Hot-stage ring: vented interstage
  const hsr = new THREE.Group();
  const ringTop = new THREE.Mesh(new THREE.CylinderGeometry(R, R, 0.9, 64), steelMat(1, 41, 0x9a9ea2));
  ringTop.position.y = H - 0.45;
  const ringBot = ringTop.clone(); ringBot.position.y = H - 3.9;
  hsr.add(ringTop, ringBot);
  const ventMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1b, metalness: 0.5, roughness: 0.8 });
  const core = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.93, R * 0.93, 2.6, 48), ventMat);
  core.position.y = H - 2.2;
  hsr.add(core);
  const strutGeo = new THREE.BoxGeometry(0.55, 2.6, 0.7);
  const strutMat = steelMat(1, 43, 0xa8acb0);
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    const s = new THREE.Mesh(strutGeo, strutMat);
    s.position.set(Math.cos(a) * (R - 0.25), H - 2.2, Math.sin(a) * (R - 0.25));
    s.rotation.y = -a;
    s.rotation.z = 0.35;
    hsr.add(s);
  }
  root.add(hsr);
  // Top dome
  const domeGeo = new THREE.SphereGeometry(R * 0.98, 48, 12, 0, Math.PI * 2, 0, Math.PI / 2);
  const dome = new THREE.Mesh(domeGeo, steelMat(6, 47, 0x9ea3a8));
  dome.scale.y = 0.28; dome.position.y = H - 0.9;
  dome.userData.noShadow = true;
  root.add(dome);
  // Bottom heat shield plate
  const plate = new THREE.Mesh(new THREE.CircleGeometry(R, 48), em.dark);
  plate.rotation.x = Math.PI / 2; plate.position.y = 0.02;
  root.add(plate);

  // Raceway / conduit and chines along the tank
  const race = new THREE.Mesh(new THREE.BoxGeometry(0.7, tankLen + 2, 0.9), steelMat(20, 57, 0xb8bcc0));
  race.position.set(R * Math.cos(2.3), 4.2 + tankLen / 2, R * Math.sin(2.3));
  race.rotation.y = -2.3;
  root.add(race);
  // Stringer-ish chines near the bottom (help read rotation)
  for (const a of [0.6, 0.6 + Math.PI]) {
    const ch = new THREE.Mesh(new THREE.BoxGeometry(0.25, 10, 0.6), steelMat(4, 61, 0xa0a4a8));
    ch.position.set(Math.cos(a) * (R + 0.15), 9, Math.sin(a) * (R + 0.15));
    ch.rotation.y = -a;
    root.add(ch);
  }

  // Grid fins: four, at +x, -z, -x, +z, rotating about their radial axis.
  const finTex = gridFinTexture();
  const finMat = new THREE.MeshStandardMaterial({ color: 0x8a8d90, map: finTex, alphaTest: 0.45, transparent: false, metalness: 0.7, roughness: 0.5, side: THREE.DoubleSide });
  const finFrame = new THREE.MeshStandardMaterial({ color: 0x55585b, metalness: 0.7, roughness: 0.5 });
  const fins = [];
  const finDirs = [0, -Math.PI / 2, Math.PI, Math.PI / 2]; // angles about Y for +x, -z, -x, +z
  for (let i = 0; i < 4; i++) {
    const mount = new THREE.Group();
    mount.rotation.y = finDirs[i];
    mount.position.y = H - 7.2;
    const pivot = new THREE.Group();
    pivot.position.x = R + 0.2;
    mount.add(pivot);
    const panel = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.75, 3.3), [finFrame, finFrame, finMat, finMat, finFrame, finFrame]);
    panel.position.x = 2.4;
    panel.castShadow = true;
    pivot.add(panel);
    const actuator = new THREE.Mesh(new THREE.BoxGeometry(1.0, 1.4, 1.6), finFrame);
    actuator.position.x = 0.1;
    pivot.add(actuator);
    root.add(mount);
    fins.push(pivot);
  }

  const pinMat = new THREE.MeshStandardMaterial({ color: 0x3b3e41, metalness: 0.6, roughness: 0.5 });
  const pins = addPins(root, spec.pinOffset, pinMat);

  // 33 Raptors: 3 centre, 10 inner ring, 20 outer ring (outer ring hidden behind a shroud)
  const bell = bellGeometry(0.45, 0.68, 2.1);
  const engines = new THREE.InstancedMesh(bell, em.bell, 33);
  const m = new THREE.Matrix4();
  let k = 0;
  const ring = (n, r, off = 0) => {
    for (let i = 0; i < n; i++) {
      const a = off + (i / n) * Math.PI * 2;
      m.makeTranslation(Math.cos(a) * r, -0.1, Math.sin(a) * r);
      engines.setMatrixAt(k++, m);
    }
  };
  ring(3, 0.9); ring(10, 2.35, 0.2); ring(20, 3.75, 0.1);
  root.add(engines);
  const shroud = new THREE.Mesh(new THREE.CylinderGeometry(R, R * 0.97, 1.6, 64, 1, true), sootMat);
  shroud.position.y = -0.6;
  root.add(shroud);

  const plume = createPlume(2.6);
  plume.position.y = -2.2;
  root.add(plume);

  const glow = new THREE.Mesh(new THREE.CylinderGeometry(R * 1.12, R * 1.25, 14, 40, 1, true), glowMaterial(0xff8a4a));
  glow.position.y = 5;
  root.add(glow);

  const light = new THREE.PointLight(0xffa860, 0, 400, 1.6);
  light.position.y = -8;
  root.add(light);

  root.traverse((o) => { if (o.isMesh && !o.material.blending) { o.castShadow = true; o.receiveShadow = !o.userData.noShadow; } });
  return { root, fins, pins, plume, glow, light, kind: 'booster', spec };
}

// ---------------------------------------------------------------- Starship V3

function flapShape(rootChord, tipChord, span, sweep) {
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  s.lineTo(span, sweep);
  s.lineTo(span, sweep + tipChord);
  s.lineTo(0, rootChord);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.45, bevelEnabled: true, bevelSize: 0.08, bevelThickness: 0.08, bevelSegments: 1 });
  // shape is in XY: x = span (outward), y = along body. Extrude along Z -> thickness.
  g.translate(0, 0, -0.22);
  return g;
}

export function buildShip() {
  const spec = VEHICLES.ship;
  const H = spec.height;
  const root = new THREE.Group();
  root.name = 'StarshipV3';
  const steel = steelMat(28, 13);
  const tiles = tileTextures(3);
  const tileMat = new THREE.MeshStandardMaterial({ color: 0xffffff, map: tiles.map, normalMap: tiles.normal, normalScale: new THREE.Vector2(0.6, 0.6), metalness: 0.05, roughness: 0.82 });
  tiles.map.repeat.set(5, 9); tiles.normal.repeat.set(5, 9);
  const em = engineMaterials();

  const barrel = 39.5;
  // Steel body (leeward side) and tiled heat shield (windward, local -X)
  const body = new THREE.Mesh(new THREE.CylinderGeometry(R, R, barrel, 72, 1, true), steel);
  body.position.y = barrel / 2;
  root.add(body);
  const shieldArc = (200 / 180) * Math.PI;
  const shieldStart = Math.PI * 1.5 - shieldArc / 2; // centred on -X (theta = 270deg)
  const shield = new THREE.Mesh(new THREE.CylinderGeometry(R + 0.05, R + 0.05, barrel - 0.6, 72, 1, true, shieldStart, shieldArc), tileMat);
  shield.position.y = barrel / 2 + 0.3;
  root.add(shield);

  // Ogive nose
  const prof = [];
  const noseLen = H - barrel;
  for (let i = 0; i <= 24; i++) {
    const t = i / 24;
    const r = R * Math.sqrt(Math.max(0, 1 - t * t)) * (1 - 0.06 * t);
    prof.push(new THREE.Vector2(Math.max(0.05, r), barrel + t * noseLen));
  }
  const nose = new THREE.Mesh(new THREE.LatheGeometry(prof, 72), steel);
  root.add(nose);
  const prof2 = prof.map((p) => new THREE.Vector2(p.x + 0.05, p.y));
  const noseShield = new THREE.Mesh(new THREE.LatheGeometry(prof2.slice(0, 22), 72, shieldStart, shieldArc), tileMat);
  root.add(noseShield);

  // Aft dome / engine bay plate
  const plate = new THREE.Mesh(new THREE.CircleGeometry(R, 48), em.dark);
  plate.rotation.x = Math.PI / 2; plate.position.y = 0.02;
  root.add(plate);

  // Flaps: hinge along Y at the side of the hull, sitting on the shield edge.
  const flapMat = [tileMat, new THREE.MeshStandardMaterial({ color: 0x2a2c2e, metalness: 0.5, roughness: 0.6 })];
  const flapBlack = new THREE.MeshStandardMaterial({ color: 0x141516, metalness: 0.1, roughness: 0.85 });
  const flaps = {};
  const mk = (key, side, y0, rootC, tipC, span, sweep) => {
    const hinge = new THREE.Group();
    hinge.position.set(-0.6, y0, side * (R - 0.2));
    const geo = flapShape(rootC, tipC, span, sweep);
    const mesh = new THREE.Mesh(geo, flapBlack);
    // map shape X (span) to +/-Z, shape Y to +Y, extrusion to X
    mesh.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2;
    mesh.castShadow = true;
    hinge.add(mesh);
    const fairing = new THREE.Mesh(new THREE.BoxGeometry(1.6, rootC * 0.9, 1.1), flapMat[1]);
    fairing.position.set(0.2, rootC * 0.45, side * 0.2);
    hinge.add(fairing);
    root.add(hinge);
    flaps[key] = { hinge, side };
  };
  mk('fl', 1, 41.0, 6.2, 3.0, 3.6, 2.3);
  mk('fr', -1, 41.0, 6.2, 3.0, 3.6, 2.3);
  mk('al', 1, 1.6, 11.5, 7.5, 4.6, 2.0);
  mk('ar', -1, 1.6, 11.5, 7.5, 4.6, 2.0);

  const pinMat = new THREE.MeshStandardMaterial({ color: 0x3b3e41, metalness: 0.6, roughness: 0.5 });
  const pins = addPins(root, spec.pinOffset, pinMat);

  // Engines: 3 sea-level Raptors in the centre, 3 vacuum Raptors outside
  const sl = bellGeometry(0.5, 0.7, 2.2);
  const vac = bellGeometry(0.7, 1.15, 3.2);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const e = new THREE.Mesh(sl, em.bell);
    e.position.set(Math.cos(a) * 1.05, -0.1, Math.sin(a) * 1.05);
    root.add(e);
    const v = new THREE.Mesh(vac, em.bell);
    v.position.set(Math.cos(a + Math.PI / 3) * 3.0, -0.1, Math.sin(a + Math.PI / 3) * 3.0);
    root.add(v);
  }
  const skirt = new THREE.Mesh(new THREE.CylinderGeometry(R, R * 0.98, 1.2, 64, 1, true), em.dark);
  skirt.position.y = -0.5;
  root.add(skirt);

  const plume = createPlume(1.7);
  plume.position.y = -2.3;
  root.add(plume);

  // Reentry glow shell hugging the heat shield
  const glow = new THREE.Mesh(new THREE.CylinderGeometry(R * 1.25, R * 1.25, H * 0.95, 48, 1, true, shieldStart, shieldArc), glowMaterial(0xff6a2e));
  glow.position.y = H * 0.48;
  root.add(glow);

  const light = new THREE.PointLight(0xffa860, 0, 300, 1.6);
  light.position.y = -8;
  root.add(light);

  root.traverse((o) => { if (o.isMesh && !o.material.blending) { o.castShadow = true; o.receiveShadow = true; } });
  return { root, flaps, pins, plume, glow, light, kind: 'ship', spec };
}

/** Apply a sim pose (pos, theta, phi) to a model root. */
export function applyPose(model, pos, theta, phi) {
  model.root.position.set(pos.x, pos.y, pos.z);
  model.root.rotation.set(-phi, 0, theta, 'XYZ');
}

export function applyControls(model, src) {
  if (model.kind === 'booster' && src.fins) {
    for (let i = 0; i < 4; i++) model.fins[i].rotation.x = src.fins[i];
  }
  if (model.kind === 'ship' && src.flaps) {
    for (const k of ['fl', 'fr', 'al', 'ar']) {
      const f = model.flaps[k];
      // + folds the flap toward the leeward side (+X)
      f.hinge.rotation.y = f.side * (src.flaps[k] || 0) * 0.9;
    }
  }
}
