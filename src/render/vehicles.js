// Super Heavy and Starship V3 models. Origin = centre of the engine end; +Y = toward the nose.
// Ship heat shield faces local -X (the belly); flaps and catch pins sit at local +/-Z.
//
// Visual references (public): SpaceX's V3 updates — Super Heavy V3 flies three larger,
// fixed grid fins mounted lower to line up with the tower arms, an integrated hot-stage
// ring and 33 Raptor 3 engines without heat shrouds; Starship V3 has thinner forward
// flaps shifted toward the leeward (steel) side, a tiled windward side with chines,
// big aft flaps, and 3 sea-level + 3 vacuum Raptors.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { VEHICLES, TOWER } from '../sim/constants.js';
import { steelTextures, tileTextures } from './textures.js';
import { createPlume, glowMaterial, vaporMaterial } from './effects.js';

const R = 4.5;

// ---------------------------------------------------------------- heating shader

/** Shared per-vehicle uniforms for reentry heating. uFlow = world direction of travel. */
export function makeHeatUniforms() {
  return {
    uHeat: { value: 0 },
    uFlow: { value: new THREE.Vector3(0, -1, 0) },
    uHeatTime: { value: 0 },
    uHeatGain: { value: 7 },
  };
}

/**
 * Adds a windward glow to a standard material: surfaces facing the direction of travel
 * glow red -> orange -> yellow-white with uHeat; leeward surfaces stay cold.
 */
function heatify(mat, hu, gain = 1) {
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, hu);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vHeatN;\nvarying vec3 vHeatP;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        {
          vec4 hp = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            hp = instanceMatrix * hp;
          #endif
          vHeatP = (modelMatrix * hp).xyz;
          vHeatN = (vec4(transformedNormal, 0.0) * viewMatrix).xyz;
        }`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vHeatN;\nvarying vec3 vHeatP;\nuniform float uHeat, uHeatTime, uHeatGain;\nuniform vec3 uFlow;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        if (uHeat > 0.001) {
          float hExpo = max(dot(normalize(vHeatN), uFlow), 0.0);
          float hFl = 0.85 + 0.15 * sin(uHeatTime * 23.0 + vHeatP.y * 1.7) * sin(uHeatTime * 17.0 + vHeatP.x * 2.3 + vHeatP.z);
          float hG = uHeat * pow(hExpo, 1.5) * hFl;
          vec3 hCol = mix(vec3(0.50, 0.03, 0.0), vec3(1.0, 0.34, 0.04), smoothstep(0.12, 0.55, hG));
          hCol = mix(hCol, vec3(1.0, 0.75, 0.42), smoothstep(0.6, 1.0, hG));
          totalEmissiveRadiance += hCol * hG * uHeatGain * ${gain.toFixed(2)};
        }`);
  };
  mat.customProgramCacheKey = () => 'heat' + gain;
  return mat;
}

function steelMaterial(t, hu, { tint = 0xffffff, envI = 1.75, normalScale = 0.55 } = {}) {
  const m = new THREE.MeshStandardMaterial({
    color: tint, map: t.map, roughnessMap: t.orm, metalnessMap: t.orm, normalMap: t.normal,
    normalScale: new THREE.Vector2(normalScale, normalScale), metalness: 1, roughness: 1, envMapIntensity: envI,
  });
  return heatify(m, hu);
}

function plainMaterial(hu, params, gain = 1) {
  return heatify(new THREE.MeshStandardMaterial(params), hu, gain);
}

// ---------------------------------------------------------------- shared parts

/** Raptor bell profile: throat at y = 0, exit at y = -len. */
function bellGeometry(rThroat, rExit, len, segs = 28) {
  const pts = [];
  for (let i = 0; i <= 14; i++) {
    const t = i / 14;
    pts.push(new THREE.Vector2(rThroat + (rExit - rThroat) * Math.pow(t, 0.58), -t * len));
  }
  return new THREE.LatheGeometry(pts, segs);
}

function placeInstances(mesh, list) {
  const m = new THREE.Matrix4();
  list.forEach((p, i) => { m.makeTranslation(p[0], p[1], p[2]); mesh.setMatrixAt(i, m); });
  mesh.instanceMatrix.needsUpdate = true;
  return mesh;
}

/**
 * Engine cluster: bells, compact Raptor 3 power heads, and per-group nozzle glow.
 * groups: [{ name, list: [[x,y,z],...], bell }]
 */
function buildEngines(root, groups, hu) {
  const bellMat = plainMaterial(hu, { color: 0x40393a, metalness: 0.85, roughness: 0.42, side: THREE.DoubleSide, envMapIntensity: 1.6 }, 1.4);
  const headMat = plainMaterial(hu, { color: 0x2a2b2d, metalness: 0.7, roughness: 0.55 });
  const out = {};
  for (const g of groups) {
    const bells = placeInstances(new THREE.InstancedMesh(g.bell.geo, bellMat, g.list.length), g.list);
    bells.castShadow = true;
    root.add(bells);
    const head = placeInstances(new THREE.InstancedMesh(new THREE.CylinderGeometry(g.bell.rt * 1.35, g.bell.rt * 1.1, 1.1, 12), headMat, g.list.length), g.list.map((p) => [p[0], p[1] + 0.55, p[2]]));
    root.add(head);
    // nozzle interior glow (visible looking up into lit engines)
    const glowGeo = bellGeometry(g.bell.rt * 0.92, g.bell.re * 0.93, g.bell.len * 0.96, 20);
    const glowMat = new THREE.MeshBasicMaterial({ color: 0xffb070, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.BackSide, toneMapped: false });
    const glow = placeInstances(new THREE.InstancedMesh(glowGeo, glowMat, g.list.length), g.list);
    glow.renderOrder = 3;
    root.add(glow);
    out[g.name] = { bells, glow, list: g.list, bell: g.bell };
  }
  return out;
}

function catchPins(root, y, hu) {
  const mat = plainMaterial(hu, { color: 0x4a4d50, metalness: 0.75, roughness: 0.45 });
  const markMat = new THREE.MeshStandardMaterial({ color: 0x2a2208, emissive: 0xf2c230, emissiveIntensity: 0.6, roughness: 0.5 });
  const pins = [];
  for (const s of [1, -1]) {
    const len = TOWER.pinReach + 0.35;
    const g = new THREE.Group();
    // Pin bottom face sits exactly at pinOffset = the arm-top / catch-rail surface at a catch.
    const pin = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.95, len), mat);
    pin.position.set(0, y + 0.475, s * (R - 0.35 + len / 2));
    pin.castShadow = true;
    g.add(pin);
    const gusset = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.05, 1.5, 4, 1), mat);
    gusset.rotation.y = Math.PI / 4;
    gusset.scale.set(1, 1, 0.9);
    gusset.position.set(0, y - 0.75, s * (R + 0.15));
    g.add(gusset);
    const mark = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.3, 0.06), markMat);
    mark.position.set(0, y + 0.5, s * (R - 0.35 + len + 0.03));
    g.add(mark);
    root.add(g);
    pins.push(pin);
  }
  return { pins, markMat };
}

// ---------------------------------------------------------------- Super Heavy V3

/** One lattice grid fin in pivot space: span along +X (radial), width along Z, depth along Y. */
function gridFinGeometry(span, width, depth) {
  const parts = [];
  const frame = 0.2;
  const box = (sx, sy, sz, x, y, z, ry = 0) => {
    const g = new THREE.BoxGeometry(sx, sy, sz);
    if (ry) g.rotateY(ry);
    g.translate(x, y, z);
    parts.push(g);
  };
  const x0 = 0.35, x1 = x0 + span;
  box(span, depth, frame, x0 + span / 2, 0, width / 2 - frame / 2);
  box(span, depth, frame, x0 + span / 2, 0, -width / 2 + frame / 2);
  box(frame, depth, width, x1 - frame / 2, 0, 0);
  box(frame * 1.6, depth * 1.05, width, x0 + frame * 0.8, 0, 0);
  // diagonal lattice, clipped to the frame
  const step = 0.46, t = 0.075;
  const xa = x0 + frame, xb = x1 - frame, za = -width / 2 + frame, zb = width / 2 - frame;
  for (const dir of [1, -1]) {
    for (let c = -(xb - xa) - (zb - za); c <= (xb - xa) + (zb - za); c += step) {
      // line: z = dir * (x - xa) + c + za ... param along x
      const pts = [];
      const zAt = (x) => za + c + dir * (x - xa);
      const xAt = (z) => xa + (z - za - c) / dir;
      for (const x of [xa, xb]) { const z = zAt(x); if (z >= za - 1e-6 && z <= zb + 1e-6) pts.push([x, z]); }
      for (const z of [za, zb]) { const x = xAt(z); if (x > xa + 1e-6 && x < xb - 1e-6) pts.push([x, z]); }
      if (pts.length < 2) continue;
      const [p, q] = pts;
      const L = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (L < 0.2) continue;
      box(L, depth * 0.96, t, (p[0] + q[0]) / 2, 0, (p[1] + q[1]) / 2, -Math.atan2(q[1] - p[1], q[0] - p[0]));
    }
  }
  // root shaft
  const shaft = new THREE.CylinderGeometry(0.32, 0.32, 0.9, 12);
  shaft.rotateZ(Math.PI / 2);
  shaft.translate(0.2, 0, 0);
  parts.push(shaft);
  return mergeGeometries(parts.map((g) => g.toNonIndexed()));
}

export function buildBooster() {
  const spec = VEHICLES.booster;
  const H = spec.height;
  const root = new THREE.Group();
  root.name = 'SuperHeavyV3';
  const hu = makeHeatUniforms();
  hu.uHeatGain.value = 5;

  const bodyLen = 67.6;
  const steel = steelMaterial(steelTextures(37, 7, { soot: 0.85, frost: [0.065, 0.25], heatTint: true }), hu);
  const body = new THREE.Mesh(new THREE.CylinderGeometry(R, R, bodyLen, 96, 1, true), steel);
  body.position.y = bodyLen / 2;
  root.add(body);

  // Integrated hot-stage ring: solid bands with slanted vent slats over a dark core.
  const bandMat = steelMaterial(steelTextures(2, 41, { soot: 0.3, height: 256 }), hu, { tint: 0xd8dadc });
  const lower = new THREE.Mesh(new THREE.CylinderGeometry(R, R, 0.6, 96, 1, true), bandMat);
  lower.position.y = bodyLen + 0.3;
  const upper = new THREE.Mesh(new THREE.CylinderGeometry(R, R, 0.7, 96, 1, true), bandMat);
  upper.position.y = H - 0.35;
  root.add(lower, upper);
  const coreMat = new THREE.MeshStandardMaterial({ color: 0x141415, metalness: 0.4, roughness: 0.85 });
  const core = new THREE.Mesh(new THREE.CylinderGeometry(R - 0.3, R - 0.3, 2.2, 48, 1, true), coreMat);
  core.position.y = bodyLen + 1.7;
  root.add(core);
  const slatGeo = new THREE.BoxGeometry(0.34, 2.25, 0.5);
  const slatMat = plainMaterial(hu, { color: 0x6a6866, metalness: 0.75, roughness: 0.6, envMapIntensity: 1.2 });
  const slats = new THREE.InstancedMesh(slatGeo, slatMat, 40);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * Math.PI * 2;
    e.set(0, -a, 0.42, 'YXZ');
    q.setFromEuler(e);
    m4.compose(new THREE.Vector3(Math.cos(a) * (R - 0.2), bodyLen + 1.7, Math.sin(a) * (R - 0.2)), q, new THREE.Vector3(1, 1, 1));
    slats.setMatrixAt(i, m4);
  }
  slats.castShadow = true;
  root.add(slats);
  // forward dome (seen after staging), sooty from Starship's engines
  const domeR = 9.0;
  const dome = new THREE.Mesh(new THREE.SphereGeometry(domeR, 48, 10, 0, Math.PI * 2, 0, Math.asin(R / domeR)),
    new THREE.MeshStandardMaterial({ color: 0x3b3735, metalness: 0.8, roughness: 0.55 }));
  dome.position.y = H + 0.15 - domeR;
  root.add(dome);

  // Aft: engine-bay floor, skirt stiffener ring and strakes.
  const darkMat = plainMaterial(hu, { color: 0x262422, metalness: 0.6, roughness: 0.7 }, 1.2);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(R - 0.05, 64), darkMat);
  floor.rotation.x = Math.PI / 2; floor.position.y = 1.5;
  root.add(floor);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(R, 0.16, 8, 96), darkMat);
  ring.rotation.x = Math.PI / 2; ring.position.y = 0.05;
  root.add(ring);
  const strakes = new THREE.InstancedMesh(new THREE.BoxGeometry(0.16, 3.2, 0.24), darkMat, 32);
  for (let i = 0; i < 32; i++) {
    const a = (i / 32) * Math.PI * 2 + 0.05;
    m4.compose(new THREE.Vector3(Math.cos(a) * (R + 0.08), 1.7, Math.sin(a) * (R + 0.08)), q.setFromEuler(e.set(0, -a, 0)), new THREE.Vector3(1, 1, 1));
    strakes.setMatrixAt(i, m4);
  }
  root.add(strakes);

  // Raceway and pressurisation lines (kept away from the arms at +/-Z).
  const raceMat = steelMaterial(steelTextures(30, 57, { soot: 0.5, height: 1024 }), hu, { tint: 0xc4c8cc });
  const race = new THREE.Mesh(new THREE.BoxGeometry(0.62, 61, 0.95), raceMat);
  const ra = Math.PI * 1.1;
  race.position.set(Math.cos(ra) * (R + 0.28), 35.2, Math.sin(ra) * (R + 0.28));
  race.rotation.y = -ra;
  root.add(race);
  for (const [a, rr] of [[Math.PI * 0.92, 0.22], [Math.PI * 0.96, 0.16]]) {
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(rr, rr, 60, 10), raceMat);
    pipe.position.set(Math.cos(a) * (R + rr + 0.05), 35, Math.sin(a) * (R + rr + 0.05));
    root.add(pipe);
  }

  // Three large fixed grid fins, low enough to sit just above the arms at a catch.
  const finMat = plainMaterial(hu, { color: 0x6d7175, metalness: 0.85, roughness: 0.4, envMapIntensity: 1.7 }, 1.6);
  const finGeo = gridFinGeometry(4.8, 3.6, 0.9);
  const housingMat = steelMaterial(steelTextures(3, 71, { soot: 0.2, height: 256 }), hu);
  const fins = [];
  const finAz = [0, (2 * Math.PI) / 3, (4 * Math.PI) / 3]; // +X (outboard at a catch) and toward the tower
  const finY = 66.9;
  for (const a of finAz) {
    const mount = new THREE.Group();
    mount.rotation.y = -a;
    mount.position.y = finY;
    const housing = new THREE.Mesh(new THREE.BoxGeometry(1.0, 1.6, 1.5), housingMat);
    housing.position.set(R + 0.25, 0.1, 0);
    housing.castShadow = true;
    mount.add(housing);
    const pivot = new THREE.Group();
    pivot.position.x = R + 0.45;
    const fin = new THREE.Mesh(finGeo, finMat);
    fin.castShadow = true;
    pivot.add(fin);
    mount.add(pivot);
    root.add(mount);
    fins.push({ pivot, az: a });
  }

  const pins = catchPins(root, spec.pinOffset, hu);

  // 33 Raptor 3: 3 centre, 10 inner ring, 20 outer ring. No heat shrouds on V3.
  const sl = { geo: bellGeometry(0.3, 0.66, 2.45), rt: 0.3, re: 0.66, len: 2.45 };
  const ringPts = (n, r, off, y) => Array.from({ length: n }, (_, i) => { const a = off + (i / n) * Math.PI * 2; return [Math.cos(a) * r, y, Math.sin(a) * r]; });
  const engines = buildEngines(root, [
    { name: 'centre', list: ringPts(3, 1.05, 0.5, 0.55), bell: sl },
    { name: 'inner', list: ringPts(10, 2.45, 0.2, 0.55), bell: sl },
    { name: 'outer', list: ringPts(20, 3.82, 0.1, 0.75), bell: sl },
  ], hu);

  const plume = createPlume({ cluster: 'booster' });
  plume.position.y = -1.9;
  root.add(plume);

  // Shock/vapour collar for the transonic part of the return.
  const vapor = new THREE.Mesh(new THREE.CylinderGeometry(10.5, 5.2, 30, 48, 6, true), vaporMaterial());
  vapor.position.y = 18;
  vapor.renderOrder = 4;
  vapor.visible = false;
  root.add(vapor);

  // Hot shock layer around the engine end during the high-speed part of the return.
  const glow = new THREE.Mesh(new THREE.CylinderGeometry(R * 1.12, R * 1.3, 10, 40, 1, true), glowMaterial(0xff7a38));
  glow.position.y = 3.5;
  glow.renderOrder = 4;
  root.add(glow);

  const light = new THREE.PointLight(0xffa860, 0, 260, 1.6);
  light.position.y = -12;
  root.add(light);

  root.traverse((o) => { if (o.isMesh && !(o.material.blending > 1) && !o.material.transparent) { o.castShadow = true; o.receiveShadow = true; } });
  return { root, fins, pins: pins.pins, pinMark: pins.markMat, plume, glow, vapor, light, engines, heat: hu, kind: 'booster', spec, topY: H };
}

// ---------------------------------------------------------------- Starship V3

function flapGeometry(pts, thick) {
  const s = new THREE.Shape();
  s.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) s.lineTo(pts[i][0], pts[i][1]);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: thick, bevelEnabled: true, bevelSize: 0.07, bevelThickness: 0.06, bevelSegments: 2, curveSegments: 4 });
  g.translate(0, 0, -thick / 2);
  return g;
}

const noseR = (t) => R * Math.pow(Math.max(0, 1 - t * t), 0.58) * (1 - 0.04 * t);

export function buildShip() {
  const spec = VEHICLES.ship;
  const H = spec.height;
  const root = new THREE.Group();
  root.name = 'StarshipV3';
  const hu = makeHeatUniforms();
  hu.uHeatGain.value = 8;

  const barrel = 39.5;
  const noseLen = H - barrel;
  const steelT = steelTextures(22, 13, { soot: 0.45 });
  const steel = steelMaterial(steelT, hu);
  const tiles = tileTextures(3);
  const tileMat = plainMaterial(hu, {
    color: 0xffffff, map: tiles.map, normalMap: tiles.normal, normalScale: new THREE.Vector2(0.7, 0.7),
    roughnessMap: tiles.orm, metalness: 0.0, roughness: 1.0, envMapIntensity: 0.6,
  }, 1.0);
  const arc = (168 / 180) * Math.PI;
  const arcStart = Math.PI * 1.5 - arc / 2; // centred on -X
  tiles.map.repeat.set(1.25, 3.8); tiles.normal.repeat.copy(tiles.map.repeat); tiles.orm.repeat.copy(tiles.map.repeat);

  const body = new THREE.Mesh(new THREE.CylinderGeometry(R, R, barrel, 96, 1, true), steel);
  body.position.y = barrel / 2;
  root.add(body);
  const shield = new THREE.Mesh(new THREE.CylinderGeometry(R + 0.04, R + 0.04, barrel - 0.4, 72, 1, true, arcStart, arc), tileMat);
  shield.position.y = barrel / 2 + 0.2;
  root.add(shield);

  // Ogive nose: steel lee side, tiles wrapping the windward side almost to the tip.
  const prof = [];
  for (let i = 0; i <= 32; i++) {
    const t = i / 32;
    prof.push(new THREE.Vector2(Math.max(0.001, noseR(t)), barrel + t * noseLen));
  }
  const noseSteelT = steelTextures(6, 29, { soot: 0, height: 512 });
  const nose = new THREE.Mesh(new THREE.LatheGeometry(prof, 96), steelMaterial(noseSteelT, hu));
  root.add(nose);
  const noseTiles = tileTextures(5);
  noseTiles.map.repeat.set(1.25, 1.1); noseTiles.normal.repeat.copy(noseTiles.map.repeat); noseTiles.orm.repeat.copy(noseTiles.map.repeat);
  const noseTileMat = plainMaterial(hu, { color: 0xffffff, map: noseTiles.map, normalMap: noseTiles.normal, roughnessMap: noseTiles.orm, metalness: 0, roughness: 1, envMapIntensity: 0.6 });
  const prof2 = prof.slice(0, 30).map((p) => new THREE.Vector2(p.x + 0.04, p.y));
  root.add(new THREE.Mesh(new THREE.LatheGeometry(prof2, 72, arcStart, arc), noseTileMat));

  // Chines along the tile edge (kept inside the arms' clearance).
  const chineMat = plainMaterial(hu, { color: 0x0b0b0c, metalness: 0.1, roughness: 0.85 });
  for (const s of [1, -1]) {
    const a = Math.PI + s * (84 / 180) * Math.PI; // angle from +X toward +Z
    const ch = new THREE.Mesh(new THREE.BoxGeometry(0.22, 34.5, 0.26), chineMat);
    ch.position.set(Math.cos(a) * (R + 0.11), 18.5, Math.sin(a) * (R + 0.11));
    ch.rotation.y = -a;
    root.add(ch);
  }

  // Aft engine bay and skirt.
  const darkMat = plainMaterial(hu, { color: 0x1d1e20, metalness: 0.5, roughness: 0.7 }, 1.2);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(R - 0.05, 64), darkMat);
  floor.rotation.x = Math.PI / 2; floor.position.y = 1.0;
  root.add(floor);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(R, 0.14, 8, 96), darkMat);
  ring.rotation.x = Math.PI / 2; ring.position.y = 0.05;
  root.add(ring);

  // Payload door (Starlink "Pez" slot) on the lee side.
  const door = new THREE.Mesh(new THREE.BoxGeometry(0.12, 3.6, 3.2), new THREE.MeshStandardMaterial({ color: 0x18191b, metalness: 0.6, roughness: 0.6 }));
  door.position.set(R - 0.02, 29.5, 0);
  root.add(door);
  // lee-side raceway
  const race = new THREE.Mesh(new THREE.BoxGeometry(0.5, 36, 0.7), steelMaterial(steelTextures(20, 91, { soot: 0.3, height: 1024 }), hu, { tint: 0xc4c8cc }));
  const ra = 0.55;
  race.position.set(Math.cos(ra) * (R + 0.22), 19.5, Math.sin(ra) * (R + 0.22));
  race.rotation.y = -ra;
  root.add(race);

  // Flaps. Each: az group (position on the hull, local X = outward) -> tilt (follows the
  // nose) -> fold group (rotates about the hinge) -> tiled slab + steel lee skin.
  const flapSteelT = steelTextures(4, 33, { soot: 0, height: 512 });
  const flapSteel = steelMaterial(flapSteelT, hu, { normalScale: 0.3 });
  flapSteel.side = THREE.DoubleSide;
  const flapTile = plainMaterial(hu, { color: 0x111213, metalness: 0.05, roughness: 0.85, envMapIntensity: 0.5 }, 1.25);
  const hingeMat = steelMaterial(steelTextures(6, 35, { soot: 0.2, height: 512 }), hu);
  const flaps = {};
  const mkFlap = (key, side, az, y0, y1, pts, thick, fairing) => {
    const t0 = (y0 - barrel) / noseLen, t1 = (y1 - barrel) / noseLen;
    const r0 = y0 > barrel ? noseR(t0) : R, r1 = y1 > barrel ? noseR(t1) : R;
    const azG = new THREE.Group();
    azG.rotation.y = -az;
    azG.position.set(Math.cos(az) * (r0 + 0.12), y0, Math.sin(az) * (r0 + 0.12));
    const tilt = new THREE.Group();
    tilt.rotation.z = Math.atan2(r0 - r1, y1 - y0);
    azG.add(tilt);
    const fold = new THREE.Group();
    tilt.add(fold);
    const slab = new THREE.Mesh(flapGeometry(pts, thick), flapTile);
    slab.castShadow = true;
    fold.add(slab);
    const skinShape = new THREE.Shape(pts.map((p) => new THREE.Vector2(p[0], p[1])));
    const skin = new THREE.Mesh(new THREE.ShapeGeometry(skinShape), flapSteel);
    skin.position.z = -side * (thick / 2 + 0.075);
    fold.add(skin);
    if (fairing) {
      const f = new THREE.Mesh(new THREE.BoxGeometry(1.25, Math.hypot(y1 - y0, r0 - r1) * 0.92, 1.1), hingeMat);
      f.position.set(-0.1, Math.hypot(y1 - y0, r0 - r1) * 0.47, -side * 0.75);
      f.castShadow = true;
      tilt.add(f);
    }
    root.add(azG);
    flaps[key] = { fold, side };
  };
  // Forward flaps: thinner, shifted toward the lee side, hinged along the nose.
  const fAz = (65 / 180) * Math.PI;
  const fwdPts = [[0, 0], [2.85, 0.9], [2.85, 3.2], [0, 5.3]];
  mkFlap('fl', 1, fAz, 42.4, 47.7, fwdPts, 0.32, false);
  mkFlap('fr', -1, -fAz, 42.4, 47.7, fwdPts, 0.32, false);
  // Aft flaps: large, on the chines at +/-Z, with leeward hinge fairings.
  const aftPts = [[0, 0], [4.5, 1.2], [4.5, 7.6], [0, 11.0]];
  mkFlap('al', 1, Math.PI / 2, 1.0, 12.0, aftPts, 0.42, true);
  mkFlap('ar', -1, -Math.PI / 2, 1.0, 12.0, aftPts, 0.42, true);

  const pins = catchPins(root, spec.pinOffset, hu);

  // Engines: 3 sea-level Raptors in the centre, 3 vacuum Raptors outside.
  const sl = { geo: bellGeometry(0.3, 0.66, 2.45), rt: 0.3, re: 0.66, len: 2.45 };
  const vac = { geo: bellGeometry(0.36, 1.18, 3.5), rt: 0.36, re: 1.18, len: 3.5 };
  const pts = (n, r, off, y) => Array.from({ length: n }, (_, i) => { const a = off + (i / n) * Math.PI * 2; return [Math.cos(a) * r, y, Math.sin(a) * r]; });
  const engines = buildEngines(root, [
    { name: 'sl', list: pts(3, 1.15, 0, 0.6), bell: sl },
    { name: 'vac', list: pts(3, 3.02, Math.PI / 3, 0.75), bell: vac },
  ], hu);

  const plume = createPlume({ cluster: 'ship' });
  plume.position.y = -1.9;
  root.add(plume);

  // Plasma sheath hugging the windward side during reentry.
  const glow = new THREE.Mesh(new THREE.CylinderGeometry(R * 1.2, R * 1.2, H * 0.96, 48, 1, true), glowMaterial(0xff6a2e));
  glow.position.y = H * 0.48;
  glow.renderOrder = 4;
  root.add(glow);

  const light = new THREE.PointLight(0xffa860, 0, 220, 1.6);
  light.position.y = -10;
  root.add(light);

  root.traverse((o) => { if (o.isMesh && !(o.material.blending > 1) && !o.material.transparent) { o.castShadow = true; o.receiveShadow = true; } });
  return { root, flaps, pins: pins.pins, pinMark: pins.markMat, plume, glow, light, engines, heat: hu, kind: 'ship', spec, topY: H };
}

/** Apply a sim pose (pos, theta, phi) to a model root. */
export function applyPose(model, pos, theta, phi) {
  model.root.position.set(pos.x, pos.y, pos.z);
  model.root.rotation.set(-phi, 0, theta, 'XYZ');
}

export function applyControls(model, src) {
  if (model.kind === 'booster' && src.fins) {
    // The sim drives a pitch pair (fins[1]/[3]) and a roll pair (fins[0]/[2]);
    // each of the three V3 fins takes the component matching its azimuth.
    const f = src.fins;
    for (const fin of model.fins) fin.pivot.rotation.x = f[0] * Math.cos(fin.az) - f[1] * Math.sin(fin.az);
  }
  if (model.kind === 'ship' && src.flaps) {
    for (const k of ['fl', 'fr', 'al', 'ar']) {
      const f = model.flaps[k];
      // + folds the flap toward the leeward side (+X)
      f.fold.rotation.y = f.side * (src.flaps[k] || 0) * 0.9;
    }
  }
}
