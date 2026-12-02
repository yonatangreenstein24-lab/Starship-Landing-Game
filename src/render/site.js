// Launch tower with carriage and chopstick arms, launch mount, pad and surroundings.
// Arm geometry comes from TOWER in src/sim/constants.js; the yellow catch rails are
// drawn over exactly the catchX +/- catchXTol span the catch check uses, and their top
// surface is the arm-top height (tower.top) where the catch pins come to rest.
import * as THREE from 'three';
import { TOWER } from '../sim/constants.js';
import { stripeTexture, concreteTexture, steelTextures, rng } from './textures.js';

const towerSteel = () => new THREE.MeshStandardMaterial({ color: 0x8a9096, metalness: 0.55, roughness: 0.55, envMapIntensity: 1.4 });
const darkSteel = () => new THREE.MeshStandardMaterial({ color: 0x4d5257, metalness: 0.65, roughness: 0.55 });

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _e = new THREE.Euler();
function instancedBoxes(list, material, { cast = true } = {}) {
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), material, list.length);
  list.forEach((b, i) => {
    _p.set(b.x, b.y, b.z);
    _e.set(b.rx || 0, b.ry || 0, b.rz || 0, b.order || 'XYZ');
    _q.setFromEuler(_e);
    _s.set(b.sx, b.sy, b.sz);
    _m.compose(_p, _q, _s);
    mesh.setMatrixAt(i, _m);
  });
  mesh.castShadow = cast;
  mesh.receiveShadow = true;
  return mesh;
}

/** Lattice tower column centred at (cx, 0, cz): legs, X-bracing on every face, section belts, decks. */
function buildColumn(cx, cz, half, height, mat, { detail = 1 } = {}) {
  const g = new THREE.Group();
  const boxes = [];
  const leg = 1.35;
  const li = half - leg / 2;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    boxes.push({ x: cx + sx * li, y: height / 2, z: cz + sz * li, sx: leg, sy: height, sz: leg });
  }
  const bays = 24;
  const bay = height / bays;
  const w = 2 * li;
  const diagL = Math.hypot(w, bay);
  const ang = Math.atan2(bay, w);
  for (let i = 0; i <= bays; i++) {
    const y = Math.min(height - 0.35, i * bay + 0.35);
    const belt = i % 4 === 0;
    const hs = belt ? 0.95 : 0.55;
    for (const s of [-1, 1]) {
      boxes.push({ x: cx, y, z: cz + s * li, sx: w, sy: hs, sz: hs });
      boxes.push({ x: cx + s * li, y, z: cz, sx: hs, sy: hs, sz: w });
    }
    if (i < bays) {
      const ym = i * bay + bay / 2;
      for (const s of [-1, 1]) for (const d of [-1, 1]) {
        if (detail < 1 && d > 0) continue;
        boxes.push({ x: cx, y: ym, z: cz + s * li, sx: diagL, sy: 0.34, sz: 0.34, rz: d * ang });
        boxes.push({ x: cx + s * li, y: ym, z: cz, sx: 0.34, sy: 0.34, sz: diagL, rx: -d * ang });
      }
      if (detail >= 1 && i % 3 === 1) {
        // grating deck and a plan diagonal
        boxes.push({ x: cx, y: i * bay + 0.75, z: cz, sx: w - 0.6, sy: 0.12, sz: w - 0.6 });
      }
    }
  }
  g.add(instancedBoxes(boxes, mat));
  if (detail >= 1) {
    // Elevator and stair core: darker, slimmer than the column, with open bays.
    const coreMat = new THREE.MeshStandardMaterial({ color: 0x3a3e42, metalness: 0.4, roughness: 0.8 });
    const core = new THREE.Mesh(new THREE.BoxGeometry(2.6, height - 2, 2.6), coreMat);
    core.position.set(cx - 0.9, height / 2, cz + 0.9);
    core.castShadow = core.receiveShadow = true;
    g.add(core);
    const stairs = [];
    for (let i = 0; i < bays * 2; i++) {
      stairs.push({ x: cx + 1.4, y: i * bay / 2 + bay / 4, z: cz - 1.1, sx: 2.2, sy: 0.18, sz: Math.hypot(1.6, bay / 2), rx: (i % 2 ? 1 : -1) * Math.atan2(bay / 2, 1.6) });
    }
    g.add(instancedBoxes(stairs, coreMat, { cast: false }));
  }
  return g;
}

/** One chopstick arm in arm-local space: pivot at origin, extends along +X, top surface at y = 0. */
function buildArm(side, mat, plateMat) {
  const L = TOWER.armLength, w = TOWER.armHalfWidth, D = TOWER.armDepth;
  const g = new THREE.Group();
  const boxes = [];
  const depthAt = (x) => (x < L * 0.62 ? D : D - (D - 2.9) * ((x - L * 0.62) / (L * 0.38)));
  const zc = w - 0.32;
  // top chords and deck
  for (const z of [-zc, zc]) boxes.push({ x: L / 2, y: -0.42, z, sx: L, sy: 0.72, sz: 0.64 });
  // bottom chords (straight, then tapering up toward the tip)
  const xk = L * 0.62;
  for (const z of [-zc, zc]) {
    boxes.push({ x: xk / 2 + 0.3, y: -D + 0.36, z, sx: xk - 0.6, sy: 0.72, sz: 0.64 });
    const x2 = L - 0.3, y2 = -depthAt(L) + 0.36, y1 = -D + 0.36;
    const len = Math.hypot(x2 - xk, y2 - y1);
    boxes.push({ x: (xk + x2) / 2, y: (y1 + y2) / 2, z, sx: len, sy: 0.72, sz: 0.64, rz: Math.atan2(y2 - y1, x2 - xk) });
  }
  // posts and diagonals: outer face is an open truss; inner (gap) face gets a plate
  const n = 12;
  const bay = (L - 1) / n;
  const outerZ = side * zc; // the arm's outer side is away from the gap (gap is toward -side)
  for (let i = 0; i <= n; i++) {
    const x = 0.5 + i * bay;
    const d = depthAt(x);
    for (const z of [-zc, zc]) boxes.push({ x, y: -d / 2, z, sx: 0.42, sy: d - 0.7, sz: 0.42 });
    boxes.push({ x, y: -d + 0.36, z: 0, sx: 0.36, sy: 0.36, sz: 2 * zc });
    if (i < n) {
      const dm = depthAt(x + bay / 2);
      const dl = Math.hypot(bay, dm - 1.2);
      boxes.push({ x: x + bay / 2, y: -dm / 2, z: outerZ, sx: dl, sy: 0.3, sz: 0.3, rz: (i % 2 ? 1 : -1) * Math.atan2(dm - 1.2, bay) });
      // bottom-plane diagonal
      boxes.push({ x: x + bay / 2, y: -dm + 0.36, z: 0, sx: Math.hypot(bay, 2 * zc), sy: 0.22, sz: 0.22, ry: (i % 2 ? 1 : -1) * Math.atan2(2 * zc, bay) });
    }
  }
  g.add(instancedBoxes(boxes, mat));
  // inner catch face: solid plate the hull comes to rest against
  const plateShape = new THREE.Shape();
  plateShape.moveTo(0.3, -0.75);
  plateShape.lineTo(L - 0.6, -0.75);
  plateShape.lineTo(L - 0.6, -depthAt(L - 0.6) + 0.75);
  plateShape.lineTo(xk, -D + 0.75);
  plateShape.lineTo(0.3, -D + 0.75);
  plateShape.closePath();
  const plate = new THREE.Mesh(new THREE.ExtrudeGeometry(plateShape, { depth: 0.14, bevelEnabled: false }), plateMat);
  plate.position.z = -side * (w - 0.04) - 0.07;
  plate.castShadow = plate.receiveShadow = true;
  g.add(plate);
  // deck plate
  const deck = new THREE.Mesh(new THREE.BoxGeometry(L - 0.2, 0.2, 2 * w), plateMat);
  deck.position.set(L / 2, -0.16, 0);
  deck.castShadow = deck.receiveShadow = true;
  g.add(deck);
  // Catch rail: yellow/black on the inner top edge, top face exactly at y = 0 (= tower.top),
  // spanning exactly the along-arm window the catch rule accepts.
  const d0 = TOWER.catchX - TOWER.catchXTol - TOWER.faceX;
  const d1 = TOWER.catchX + TOWER.catchXTol - TOWER.faceX;
  const railMat = new THREE.MeshStandardMaterial({ map: stripeTexture(), metalness: 0.2, roughness: 0.5, emissive: 0xffffff, emissiveMap: null, emissiveIntensity: 0 });
  railMat.emissive.setRGB(0.25, 0.18, 0.0);
  const railZ = -side * (w - 0.55);
  const rail = new THREE.Mesh(new THREE.BoxGeometry(d1 - d0, 0.3, 1.1), railMat);
  rail.position.set((d0 + d1) / 2, -0.15, railZ);
  rail.receiveShadow = true;
  g.add(rail);
  // end stops just outside the window
  const stopMat = new THREE.MeshStandardMaterial({ color: 0xf2c230, roughness: 0.5 });
  const stops = [];
  for (const d of [d0 - 0.45, d1 + 0.45]) {
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.75, 1.15), stopMat);
    b.position.set(d, 0.1, railZ);
    b.castShadow = true;
    g.add(b);
    stops.push(b);
  }
  // tip fairing
  const tipShape = new THREE.Shape();
  const dt = depthAt(L);
  tipShape.moveTo(0, 0); tipShape.lineTo(2.2, -0.6); tipShape.lineTo(2.2, -dt + 1.0); tipShape.lineTo(0, -dt); tipShape.closePath();
  const tip = new THREE.Mesh(new THREE.ExtrudeGeometry(tipShape, { depth: 2 * w, bevelEnabled: false }), plateMat);
  tip.position.set(L - 0.3, 0, -w);
  tip.castShadow = true;
  g.add(tip);
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff3020, toneMapped: false }));
  lamp.position.set(L + 1.6, -0.5, 0);
  g.add(lamp);
  // contact marker: shows where the catch pin will land on this rail (driven by catch.js)
  const marker = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.06, 1.12), new THREE.MeshBasicMaterial({ color: 0x5fdc8f, transparent: true, opacity: 0, toneMapped: false, depthWrite: false }));
  marker.position.set((d0 + d1) / 2, 0.035, railZ);
  marker.renderOrder = 3;
  g.add(marker);
  return { group: g, rail, railMat, marker, railZ, d0, d1, stops, baseLen: d1 - d0, railTol: TOWER.catchXTol };
}

export function buildSite(scene) {
  const mat = towerSteel();
  const dark = darkSteel();
  const plateMat = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, metalness: 0.6, roughness: 0.45 });
  const site = new THREE.Group();
  scene.add(site);
  const H = TOWER.height;

  // ---- main tower
  site.add(buildColumn(TOWER.columnX, 0, TOWER.columnHalf, H, mat));
  // carriage rails on the front face and the sides
  const rails = [];
  for (const s of [-1, 1]) {
    rails.push({ x: TOWER.faceX + 0.35, y: H / 2 + 2, z: s * 3.3, sx: 0.7, sy: H - 8, sz: 0.9 });
    rails.push({ x: TOWER.columnX + 1.5, y: H / 2 + 2, z: s * (TOWER.columnHalf + 0.35), sx: 0.9, sy: H - 8, sz: 0.7 });
  }
  site.add(instancedBoxes(rails, dark));
  // crane head: hoist house, drums, sheave beam over the front face, lightning mast
  const head = new THREE.Group();
  const house = new THREE.Mesh(new THREE.BoxGeometry(12.5, 7.5, 12.5), mat);
  house.position.set(TOWER.columnX, H + 3.75, 0);
  head.add(house);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(13.5, 0.6, 13.5), dark);
  roof.position.set(TOWER.columnX, H + 7.8, 0);
  head.add(roof);
  for (const s of [-1, 1]) {
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.4, 4.2, 20), dark);
    drum.rotation.x = Math.PI / 2;
    drum.position.set(TOWER.columnX - 2, H + 9.6, s * 3.2);
    head.add(drum);
  }
  const sheave = new THREE.Mesh(new THREE.BoxGeometry(5.5, 1.6, 15), dark);
  sheave.position.set(TOWER.faceX + 1.2, H + 2.5, 0);
  head.add(sheave);
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.45, 18, 8), dark);
  mast.position.set(TOWER.columnX - 3, H + 17, -3);
  head.add(mast);
  const beaconMat = new THREE.MeshBasicMaterial({ color: 0xff2a1a, toneMapped: false });
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.55, 12, 8), beaconMat);
  beacon.position.set(TOWER.columnX - 3, H + 26.3, -3);
  head.add(beacon);
  head.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  site.add(head);
  // aircraft warning lights on the corners at intervals
  const lamps = [];
  for (const y of [48, 96, H - 1]) for (const sx of [-1, 1]) for (const sz of [-1, 1]) lamps.push([TOWER.columnX + sx * (TOWER.columnHalf + 0.3), y, sz * (TOWER.columnHalf + 0.3)]);
  const lampMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.35, 8, 6), beaconMat, lamps.length);
  lamps.forEach((p, i) => { _m.makeTranslation(p[0], p[1], p[2]); lampMesh.setMatrixAt(i, _m); });
  site.add(lampMesh);

  // ---- carriage (rides at tower.top - tower.dip) wrapping the column, and the arms
  const carriage = new THREE.Group();
  const cx0 = TOWER.columnX - TOWER.columnHalf - 1.3, cx1 = TOWER.faceX + 1.2;
  const cz = TOWER.armPivotZ + 0.6;
  const cb = [];
  for (const y of [1.6, -7.8]) {
    cb.push({ x: (cx0 + cx1) / 2, y, z: cz, sx: cx1 - cx0, sy: 1.3, sz: 1.1 });
    cb.push({ x: (cx0 + cx1) / 2, y, z: -cz, sx: cx1 - cx0, sy: 1.3, sz: 1.1 });
    cb.push({ x: cx0, y, z: 0, sx: 1.1, sy: 1.3, sz: 2 * cz + 1.1 });
    cb.push({ x: cx1 - 0.5, y, z: 0, sx: 1.6, sy: 1.6, sz: 2 * cz - 1 });
  }
  for (const x of [cx0, (cx0 + cx1) / 2, cx1 - 0.5]) for (const z of [cz, -cz]) cb.push({ x, y: -3.1, z, sx: 1.0, sy: 9.4, sz: 1.0 });
  // side X-bracing
  const sideL = cx1 - cx0;
  for (const z of [cz, -cz]) for (const d of [-1, 1]) cb.push({ x: (cx0 + cx1) / 2, y: -3.1, z, sx: Math.hypot(sideL, 9.4) * 0.98, sy: 0.4, sz: 0.4, rz: d * Math.atan2(9.4, sideL) });
  carriage.add(instancedBoxes(cb, mat));
  const arms = [];
  const actuators = [];
  for (const side of [1, -1]) {
    const pivot = new THREE.Group();
    pivot.position.set(TOWER.faceX, 0, side * TOWER.armPivotZ);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(1.55, 1.55, TOWER.armDepth + 2.4, 20), dark);
    hub.position.y = -TOWER.armDepth / 2 + 0.2;
    hub.castShadow = true;
    pivot.add(hub);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(1.8, 1.8, 0.5, 20), mat);
    cap.position.y = 1.5;
    pivot.add(cap);
    const arm = buildArm(side, mat, plateMat);
    pivot.add(arm.group);
    carriage.add(pivot);
    arms.push({ pivot, side, ...arm });
    // hydraulic actuator: carriage side -> arm, re-aimed every frame
    const act = new THREE.Group();
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 1, 12), dark);
    barrel.position.y = 0.3; barrel.scale.y = 0.6;
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 1, 10), plateMat);
    rod.position.y = 0.75; rod.scale.y = 0.5;
    act.add(barrel, rod);
    carriage.add(act);
    actuators.push({ act, side, anchor: new THREE.Vector3(TOWER.faceX - 4.5, -1.6, side * (cz + 0.9)) });
  }
  site.add(carriage);
  // hoist cables from the crane head to the carriage
  const cableMat = new THREE.MeshStandardMaterial({ color: 0x2a2c2e, metalness: 0.6, roughness: 0.5 });
  const cables = [];
  for (const z of [-2.2, -0.7, 0.7, 2.2]) {
    const c = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 1, 5), cableMat);
    c.position.set(TOWER.faceX + 0.9, 0, z);
    site.add(c);
    cables.push(c);
  }

  // ---- launch mount
  const m = TOWER.mount;
  const mountGroup = new THREE.Group();
  mountGroup.position.set(m.x, 0, m.z);
  const mountSteel = new THREE.MeshStandardMaterial({ color: 0x8e9297, metalness: 0.65, roughness: 0.5 });
  const tableProf = [
    new THREE.Vector2(5.4, m.height - 3.4), new THREE.Vector2(m.radius - 1.2, m.height - 3.4), new THREE.Vector2(m.radius, m.height - 2.2),
    new THREE.Vector2(m.radius, m.height), new THREE.Vector2(5.4, m.height), new THREE.Vector2(5.4, m.height - 3.4),
  ];
  const table = new THREE.Mesh(new THREE.LatheGeometry(tableProf, 72), mountSteel);
  table.castShadow = table.receiveShadow = true;
  mountGroup.add(table);
  const concreteMat = new THREE.MeshStandardMaterial({ map: concreteTexture(8), color: 0xd8d4cc, roughness: 0.9 });
  const legs = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.26;
    legs.push({ x: Math.cos(a) * (m.radius - 1.9), y: (m.height - 3.4) / 2, z: Math.sin(a) * (m.radius - 1.9), sx: 3.4, sy: m.height - 3.4, sz: 3.0, ry: -a });
  }
  mountGroup.add(instancedBoxes(legs, concreteMat));
  const clampBoxes = [];
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2;
    clampBoxes.push({ x: Math.cos(a) * 5.15, y: m.height + 0.6, z: Math.sin(a) * 5.15, sx: 1.0, sy: 1.2, sz: 0.9, ry: -a });
  }
  mountGroup.add(instancedBoxes(clampBoxes, dark));
  const deluge = new THREE.Mesh(new THREE.CylinderGeometry(9, 9.6, 1.0, 48), new THREE.MeshStandardMaterial({ color: 0x343230, roughness: 0.75, metalness: 0.4 }));
  deluge.position.y = 0.5;
  deluge.receiveShadow = true;
  mountGroup.add(deluge);
  // deluge feed pipes running out to the tank farm
  const pipeMat = new THREE.MeshStandardMaterial({ color: 0x9da2a6, metalness: 0.6, roughness: 0.45 });
  for (const [z, r] of [[14, 0.9], [17, 0.7], [-14, 0.9]]) {
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 90, 14), pipeMat);
    pipe.rotation.z = Math.PI / 2;
    pipe.position.set(-50, r + 0.4, z);
    pipe.castShadow = pipe.receiveShadow = true;
    mountGroup.add(pipe);
  }
  site.add(mountGroup);

  // ---- concrete pad, scorch and markings
  const conc = concreteTexture();
  conc.repeat.set(9, 9);
  const padMat = new THREE.MeshStandardMaterial({ map: conc, roughness: 0.92, metalness: 0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  // Break up the repeating concrete: slab joints every 6 m, large stains, and a second
  // rotated sample of the texture blended in by world-space noise.
  padMat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vPadW;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvPadW = (modelMatrix * vec4(transformed, 1.0)).xz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec2 vPadW;
        float pH(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
        float pN(vec2 p) { vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(mix(pH(i), pH(i + vec2(1, 0)), u.x), mix(pH(i + vec2(0, 1)), pH(i + vec2(1, 1)), u.x), u.y); }`)
      .replace('#include <map_fragment>', `
        vec4 c1 = texture2D(map, vMapUv);
        vec4 c2 = texture2D(map, mat2(0.8, 0.6, -0.6, 0.8) * vPadW / 23.0);
        float bl = smoothstep(0.3, 0.7, pN(vPadW * 0.03));
        vec4 texelColor = mix(c1, c2, bl);
        diffuseColor *= texelColor;
        vec2 slab = abs(fract(vPadW / 6.0) - 0.5);
        float joint = 1.0 - smoothstep(0.0, 0.012, 0.5 - max(slab.x, slab.y));
        float fwj = fwidth(vPadW.x);
        diffuseColor.rgb *= 1.0 - 0.28 * joint * (1.0 - smoothstep(0.05, 0.4, fwj));
        diffuseColor.rgb *= 0.86 + 0.24 * pN(vPadW * 0.012) + 0.08 * (pH(floor(vPadW / 6.0)) - 0.5);
      `);
  };
  const pad = new THREE.Mesh(new THREE.CircleGeometry(160, 72), padMat);
  pad.rotation.x = -Math.PI / 2;
  pad.position.set(-25, 0.08, 0);
  pad.receiveShadow = true;
  site.add(pad);
  const scorchTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const g = c.getContext('2d');
    const r = rng(12);
    for (let i = 0; i < 60; i++) {
      const a = r() * Math.PI * 2, d = r() * 70;
      const x = 128 + Math.cos(a) * d, y = 128 + Math.sin(a) * d, rad = 20 + r() * 50;
      const grd = g.createRadialGradient(x, y, 0, x, y, rad);
      grd.addColorStop(0, `rgba(20,18,16,${0.12 + r() * 0.2})`); grd.addColorStop(1, 'rgba(20,18,16,0)');
      g.fillStyle = grd; g.fillRect(0, 0, 256, 256);
    }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  })();
  const scorch = new THREE.Mesh(new THREE.PlaneGeometry(110, 110), new THREE.MeshStandardMaterial({ map: scorchTex, transparent: true, depthWrite: false, roughness: 1, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }));
  scorch.rotation.x = -Math.PI / 2; scorch.position.set(0, 0.14, 0);
  scorch.receiveShadow = true;
  site.add(scorch);

  // ---- tank farm (scale reference): vertical GSE tanks, horizontal tanks, pipe rack
  const tankSteel = steelTextures(8, 77, { soot: 0, height: 512 });
  const tankMat = new THREE.MeshStandardMaterial({ color: 0xf2f3f4, map: tankSteel.map, metalness: 0.25, roughness: 0.4 });
  const tankPos = [[-95, 70, 6, 34], [-95, 88, 6, 34], [-95, 106, 6, 34], [-113, 70, 5, 28], [-113, 88, 5, 28], [-113, 106, 5, 28], [-75, 128, 4, 20], [-90, 128, 4, 20], [-132, 122, 7.5, 24], [-150, 122, 7.5, 24]];
  for (const [x, z, r, h] of tankPos) {
    const t = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 36), tankMat);
    t.position.set(x, h / 2, z);
    t.castShadow = t.receiveShadow = true;
    site.add(t);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(r, 28, 10, 0, Math.PI * 2, 0, Math.PI / 2), tankMat);
    cap.position.set(x, h, z); cap.scale.y = 0.35;
    cap.castShadow = true;
    site.add(cap);
  }
  for (let i = 0; i < 8; i++) {
    const t = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.4, 24, 20), tankMat);
    t.rotation.x = Math.PI / 2;
    t.position.set(-58 - i * 6.2, 3.0, -100);
    t.castShadow = t.receiveShadow = true;
    site.add(t);
  }
  const rack = [];
  for (let i = 0; i < 14; i++) rack.push({ x: -30 - i * 6, y: 2.5, z: 40, sx: 0.4, sy: 5, sz: 4 });
  rack.push({ x: -69, y: 5.1, z: 40, sx: 84, sy: 0.5, sz: 4.2 });
  site.add(instancedBoxes(rack, dark));

  // ---- small things that give scale: containers, trucks, light masts
  const r = rng(31);
  const smalls = [];
  for (let i = 0; i < 26; i++) {
    const a = r() * Math.PI * 2, d = 120 + r() * 70;
    const x = -25 + Math.cos(a) * d, z = Math.sin(a) * d;
    if (Math.abs(z - 40) < 6 || (x > -40 && Math.abs(z) < 60)) continue;
    const truck = r() > 0.6;
    smalls.push({ x, y: truck ? 1.7 : 1.3, z, sx: truck ? 3 : 2.5, sy: truck ? 3.4 : 2.6, sz: truck ? 11 : 6.1, ry: Math.round(r() * 4) * Math.PI / 2 + (r() - 0.5) * 0.2 });
  }
  const smallMat = new THREE.MeshStandardMaterial({ color: 0xc9ccd0, roughness: 0.6, metalness: 0.2 });
  site.add(instancedBoxes(smalls, smallMat));
  const masts = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + 0.4;
    const x = -25 + Math.cos(a) * 150, z = Math.sin(a) * 150;
    masts.push({ x, y: 15, z, sx: 0.5, sy: 30, sz: 0.5 });
    masts.push({ x, y: 30.5, z, sx: 2.6, sy: 1.2, sz: 1.2, ry: -a });
  }
  site.add(instancedBoxes(masts, dark));

  // ---- second pad's tower in the distance and the production site inland
  site.add(buildColumn(-80, -430, TOWER.columnHalf, H, mat, { detail: 0 }));
  const t2top = house.clone(); t2top.position.set(-80, H + 3.75, -430); site.add(t2top);
  const bayMat = new THREE.MeshStandardMaterial({ color: 0xdfe2e5, roughness: 0.65, metalness: 0.2 });
  const bays = [[-2600, 700, 130, 92, 60], [-2420, 700, 120, 80, 55], [-2800, 980, 220, 34, 120], [-2300, 1050, 90, 45, 70], [-2650, 1250, 260, 26, 90]];
  for (const [x, z, w, h, d] of bays) {
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), bayMat);
    b.position.set(x, h / 2, z);
    b.castShadow = b.receiveShadow = true;
    site.add(b);
  }

  return { site, carriage, arms, actuators, cables, railTopRef: 0 };
}

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _d = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);

/** Sync tower meshes with sim tower state; rails follow the difficulty's catch window. */
export function updateSite(s, tower, rules = TOWER) {
  for (const arm of s.arms) {
    if (arm.railTol === rules.catchXTol) continue;
    arm.railTol = rules.catchXTol;
    arm.d0 = TOWER.catchX - rules.catchXTol - TOWER.faceX;
    arm.d1 = TOWER.catchX + rules.catchXTol - TOWER.faceX;
    arm.rail.scale.x = (arm.d1 - arm.d0) / arm.baseLen;
    arm.rail.position.x = (arm.d0 + arm.d1) / 2;
    arm.rail.material.map.repeat.x = 3 * arm.rail.scale.x;
    arm.stops[0].position.x = arm.d0 - 0.45;
    arm.stops[1].position.x = arm.d1 + 0.45;
  }
  const cy = tower.top - tower.dip;
  s.carriage.position.y = cy;
  for (let i = 0; i < 2; i++) {
    const a = s.arms[i];
    a.pivot.rotation.y = -a.side * tower.angle[i];
  }
  // actuators: from the carriage anchor to a point 7 m along the arm's outer side
  for (const ac of s.actuators) {
    // arm-local point (7, -1.6, side * 1.0) on the arm's outer side, swung by the arm angle
    const a = tower.angle[ac.side > 0 ? 0 : 1];
    const ca = Math.cos(a), sa = Math.sin(a);
    _b.set(TOWER.faceX + 7 * ca - sa, -1.6, ac.side * (TOWER.armPivotZ + 7 * sa + ca));
    _a.copy(ac.anchor);
    _d.subVectors(_b, _a);
    const len = _d.length();
    ac.act.position.copy(_a);
    ac.act.quaternion.setFromUnitVectors(_up, _d.normalize());
    ac.act.scale.set(1, len, 1);
  }
  for (const c of s.cables) {
    const top = TOWER.height + 2.5;
    const bot = cy + 2.3;
    c.position.y = (top + bot) / 2;
    c.scale.y = Math.max(0.1, top - bot);
  }
}
