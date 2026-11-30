// Launch tower with chopstick arms, launch mount and the surrounding pad.
// Arm geometry comes from TOWER in src/sim/constants.js; the yellow catch rails
// are drawn over exactly the catchX +/- catchXTol span the catch check uses.
import * as THREE from 'three';
import { TOWER } from '../sim/constants.js';
import { trussTexture, stripeTexture, concreteTexture, steelTextures } from './textures.js';

const steelDark = () => new THREE.MeshStandardMaterial({ color: 0x5d6368, metalness: 0.7, roughness: 0.55 });

function instancedBoxes(list, material) {
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const mesh = new THREE.InstancedMesh(geo, material, list.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
  const e = new THREE.Euler();
  list.forEach((b, i) => {
    p.set(b.x, b.y, b.z);
    e.set(b.rx || 0, b.ry || 0, b.rz || 0);
    q.setFromEuler(e);
    s.set(b.sx, b.sy, b.sz);
    m.compose(p, q, s);
    mesh.setMatrixAt(i, m);
  });
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** Lattice tower column centred at (cx, 0, cz). */
function buildColumn(cx, cz, half, height, mat) {
  const g = new THREE.Group();
  const boxes = [];
  const leg = 1.15;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    boxes.push({ x: cx + sx * (half - leg / 2), y: height / 2, z: cz + sz * (half - leg / 2), sx: leg, sy: height, sz: leg });
  }
  const bay = 6.6;
  const levels = Math.floor(height / bay);
  const w = half * 2 - leg;
  const diagL = Math.hypot(w, bay);
  const ang = Math.atan2(bay, w);
  for (let i = 0; i <= levels; i++) {
    const y = Math.min(height - 0.3, i * bay + 0.3);
    for (const s of [-1, 1]) {
      boxes.push({ x: cx, y, z: cz + s * (half - leg / 2), sx: w, sy: 0.55, sz: 0.55 });
      boxes.push({ x: cx + s * (half - leg / 2), y, z: cz, sx: 0.55, sy: 0.55, sz: w });
    }
    if (i < levels) {
      const ym = i * bay + bay / 2;
      for (const s of [-1, 1]) {
        const flip = (i % 2) ? 1 : -1;
        boxes.push({ x: cx, y: ym, z: cz + s * (half - leg / 2), sx: diagL, sy: 0.35, sz: 0.35, rz: flip * ang });
        boxes.push({ x: cx + s * (half - leg / 2), y: ym, z: cz, sx: 0.35, sy: 0.35, sz: diagL, rx: -flip * ang });
      }
    }
  }
  g.add(instancedBoxes(boxes, mat));
  // Inner stair/elevator core gives the lattice a readable silhouette.
  const core = new THREE.Mesh(new THREE.BoxGeometry(half * 0.9, height, half * 0.9), new THREE.MeshStandardMaterial({ color: 0x3f4448, metalness: 0.4, roughness: 0.8 }));
  core.position.set(cx - half * 0.15, height / 2, cz + half * 0.2);
  core.castShadow = core.receiveShadow = true;
  g.add(core);
  return g;
}

/** One chopstick arm in arm-local space: pivot at origin, extends along +X, top surface at y = 0. */
function buildArm(side, mat, railMats) {
  const L = TOWER.armLength, w = TOWER.armHalfWidth, D = TOWER.armDepth;
  const g = new THREE.Group();
  const boxes = [];
  // chords
  for (const z of [-w + 0.3, w - 0.3]) {
    boxes.push({ x: L / 2, y: -0.35, z, sx: L, sy: 0.7, sz: 0.6 });
    boxes.push({ x: L / 2 - 1, y: -D + 0.35, z, sx: L - 2, sy: 0.7, sz: 0.6 });
  }
  // posts and diagonals on both side faces
  const n = 11;
  const bay = (L - 2) / n;
  for (let i = 0; i <= n; i++) {
    const x = 0.5 + i * bay;
    for (const z of [-w + 0.3, w - 0.3]) {
      boxes.push({ x, y: -D / 2, z, sx: 0.4, sy: D - 0.6, sz: 0.4 });
      if (i < n) {
        const dl = Math.hypot(bay, D - 1);
        boxes.push({ x: x + bay / 2, y: -D / 2, z, sx: dl, sy: 0.3, sz: 0.3, rz: (i % 2 ? 1 : -1) * Math.atan2(D - 1, bay) });
      }
    }
    boxes.push({ x, y: -D + 0.35, z: 0, sx: 0.35, sy: 0.35, sz: 2 * w - 0.6 });
  }
  g.add(instancedBoxes(boxes, mat));
  // deck plate along the top
  const deck = new THREE.Mesh(new THREE.BoxGeometry(L - 0.4, 0.18, 2 * w), new THREE.MeshStandardMaterial({ color: 0x6e757b, metalness: 0.6, roughness: 0.6 }));
  deck.position.set(L / 2, -0.12, 0);
  deck.castShadow = deck.receiveShadow = true;
  g.add(deck);
  // Catch rail: yellow/black, on the inner edge (toward the gap = -side in local Z),
  // spanning exactly the along-arm window the catch rule accepts.
  const d0 = TOWER.catchX - TOWER.catchXTol - TOWER.faceX;
  const d1 = TOWER.catchX + TOWER.catchXTol - TOWER.faceX;
  const railMat = new THREE.MeshStandardMaterial({ map: stripeTexture(), metalness: 0.2, roughness: 0.55, emissive: 0x2a2000 });
  railMats.push(railMat);
  const rail = new THREE.Mesh(new THREE.BoxGeometry(d1 - d0, 0.28, 1.1), railMat);
  rail.position.set((d0 + d1) / 2, 0.02, -side * (w - 0.55));
  rail.receiveShadow = true;
  g.add(rail);
  // bumpers at the rail ends
  for (const d of [d0, d1]) {
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.9, 1.2), new THREE.MeshStandardMaterial({ color: 0xf2c230, roughness: 0.5 }));
    b.position.set(d, 0.3, -side * (w - 0.55));
    g.add(b);
  }
  // pointed tip fairing
  const tip = new THREE.Mesh(new THREE.ConeGeometry(1.4, 3, 4), mat);
  tip.rotation.z = -Math.PI / 2;
  tip.rotation.x = Math.PI / 4;
  tip.position.set(L + 1.2, -D / 2, 0);
  g.add(tip);
  return g;
}

export function buildSite(scene) {
  const mat = steelDark();
  const site = new THREE.Group();
  scene.add(site);

  // ---- main tower
  const column = buildColumn(TOWER.columnX, 0, TOWER.columnHalf, TOWER.height, mat);
  site.add(column);
  // carriage rails on the face
  for (const s of [-1, 1]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.8, TOWER.height - 10, 1.0), mat);
    rail.position.set(TOWER.faceX + 0.4, (TOWER.height - 10) / 2 + 5, s * 3.2);
    site.add(rail);
  }
  // top structure: crane housing and mast
  const top = new THREE.Mesh(new THREE.BoxGeometry(TOWER.columnHalf * 2 + 1.5, 6, TOWER.columnHalf * 2 + 1.5), mat);
  top.position.set(TOWER.columnX, TOWER.height + 3, 0);
  top.castShadow = true;
  site.add(top);
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.4, 16, 8), mat);
  mast.position.set(TOWER.columnX, TOWER.height + 14, 0);
  site.add(mast);
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.6, 12, 8), new THREE.MeshBasicMaterial({ color: 0xff2a1a }));
  beacon.position.set(TOWER.columnX, TOWER.height + 22.3, 0);
  site.add(beacon);

  // ---- carriage + arms (moves vertically with tower.top)
  const carriage = new THREE.Group();
  const cBody = new THREE.Mesh(new THREE.BoxGeometry(3.2, 9, (TOWER.armPivotZ + 1.6) * 2), mat);
  cBody.position.set(TOWER.faceX + 1.6, -3.5, 0);
  cBody.castShadow = true;
  carriage.add(cBody);
  const arms = [];
  const railMats = [];
  for (const side of [1, -1]) {
    const pivot = new THREE.Group();
    pivot.position.set(TOWER.faceX, 0, side * TOWER.armPivotZ);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, TOWER.armDepth + 1, 16), mat);
    hub.position.y = -TOWER.armDepth / 2;
    pivot.add(hub);
    pivot.add(buildArm(side, mat, railMats));
    carriage.add(pivot);
    arms.push({ pivot, side });
  }
  site.add(carriage);

  // ---- launch mount
  const m = TOWER.mount;
  const mountGroup = new THREE.Group();
  mountGroup.position.set(m.x, 0, m.z);
  const ring = new THREE.Shape();
  ring.absarc(0, 0, m.radius, 0, Math.PI * 2, false);
  const hole = new THREE.Path();
  hole.absarc(0, 0, 5.4, 0, Math.PI * 2, true);
  ring.holes.push(hole);
  const table = new THREE.Mesh(new THREE.ExtrudeGeometry(ring, { depth: 3.2, bevelEnabled: false, curveSegments: 48 }), new THREE.MeshStandardMaterial({ color: 0x8d9296, metalness: 0.65, roughness: 0.5 }));
  table.rotation.x = -Math.PI / 2;
  table.position.y = m.height - 3.2;
  table.castShadow = table.receiveShadow = true;
  mountGroup.add(table);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.26;
    const legM = new THREE.Mesh(new THREE.BoxGeometry(2.6, m.height - 3.2, 2.6), new THREE.MeshStandardMaterial({ color: 0x9a9890, roughness: 0.85 }));
    legM.position.set(Math.cos(a) * (m.radius - 1.6), (m.height - 3.2) / 2, Math.sin(a) * (m.radius - 1.6));
    legM.castShadow = legM.receiveShadow = true;
    mountGroup.add(legM);
  }
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2;
    const clamp = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.4, 1.6), mat);
    clamp.position.set(Math.cos(a) * 5.8, m.height + 0.7, Math.sin(a) * 5.8);
    clamp.rotation.y = -a;
    mountGroup.add(clamp);
  }
  const deluge = new THREE.Mesh(new THREE.CylinderGeometry(9, 10, 1.2, 40), new THREE.MeshStandardMaterial({ color: 0x3c3a37, roughness: 0.9, metalness: 0.3 }));
  deluge.position.y = 0.6;
  deluge.receiveShadow = true;
  mountGroup.add(deluge);
  site.add(mountGroup);

  // ---- concrete pad and roads
  const conc = concreteTexture();
  const padMat = new THREE.MeshStandardMaterial({ map: conc, roughness: 0.95, metalness: 0 });
  const pad = new THREE.Mesh(new THREE.CircleGeometry(150, 64), padMat);
  pad.rotation.x = -Math.PI / 2;
  pad.position.set(-20, 0.06, 0);
  pad.receiveShadow = true;
  site.add(pad);
  const scorch = new THREE.Mesh(new THREE.CircleGeometry(34, 48), new THREE.MeshBasicMaterial({ color: 0x1c1a17, transparent: true, opacity: 0.55, depthWrite: false }));
  scorch.rotation.x = -Math.PI / 2; scorch.position.set(0, 0.09, 0);
  site.add(scorch);
  const roadMat = new THREE.MeshStandardMaterial({ color: 0x55534f, roughness: 0.95 });
  const road = new THREE.Mesh(new THREE.PlaneGeometry(4000, 12), roadMat);
  road.rotation.x = -Math.PI / 2; road.position.set(-2100, 0.05, 120);
  road.receiveShadow = true;
  site.add(road);
  const road2 = new THREE.Mesh(new THREE.PlaneGeometry(12, 560), roadMat);
  road2.rotation.x = -Math.PI / 2; road2.position.set(-150, 0.05, -100);
  site.add(road2);

  // ---- tank farm (scale reference)
  const tankSteel = steelTextures(8, 77);
  const tankMat = new THREE.MeshStandardMaterial({ color: 0xe8eaec, map: tankSteel.map, metalness: 0.55, roughness: 0.38 });
  const tankPos = [[-95, 70, 6, 34], [-95, 88, 6, 34], [-95, 106, 6, 34], [-113, 70, 5, 28], [-113, 88, 5, 28], [-113, 106, 5, 28], [-75, 128, 4, 20], [-90, 128, 4, 20], [-130, 124, 7, 22]];
  for (const [x, z, r, h] of tankPos) {
    const t = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 32), tankMat);
    t.position.set(x, h / 2, z);
    t.castShadow = t.receiveShadow = true;
    site.add(t);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(r, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), tankMat);
    cap.position.set(x, h, z);
    cap.scale.y = 0.4;
    site.add(cap);
  }
  // horizontal tanks
  for (let i = 0; i < 6; i++) {
    const t = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.4, 22, 20), tankMat);
    t.rotation.x = Math.PI / 2;
    t.position.set(-60 - i * 6, 2.6, -95);
    t.castShadow = true;
    site.add(t);
  }

  // ---- second pad's tower in the distance and the production site inland
  const tower2 = buildColumn(-60, -420, TOWER.columnHalf, TOWER.height, mat);
  site.add(tower2);
  const t2top = top.clone(); t2top.position.set(-60, TOWER.height + 3, -420); site.add(t2top);
  const bayMat = new THREE.MeshStandardMaterial({ color: 0xd9dcdf, roughness: 0.7, metalness: 0.2 });
  const bays = [[-2600, 700, 130, 95, 60], [-2420, 700, 120, 80, 55], [-2800, 980, 200, 30, 120], [-2300, 1050, 90, 45, 70]];
  for (const [x, z, w, h, d] of bays) {
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), bayMat);
    b.position.set(x, h / 2, z);
    b.castShadow = b.receiveShadow = true;
    site.add(b);
  }

  // Aircraft warning lights up the column
  const warn = new THREE.MeshBasicMaterial({ color: 0xff3020 });
  const lights = [];
  for (const y of [40, 80, 120]) {
    for (const s of [-1, 1]) {
      const l = new THREE.Mesh(new THREE.SphereGeometry(0.35, 8, 6), warn);
      l.position.set(TOWER.columnX - TOWER.columnHalf - 0.2, y, s * TOWER.columnHalf);
      site.add(l); lights.push(l);
    }
  }
  lights.push(beacon);

  return { site, carriage, arms, railMats, lights };
}

/** Sync tower meshes with sim tower state. */
export function updateSite(s, tower, time = 0) {
  s.carriage.position.y = tower.top - tower.dip;
  const on = Math.sin(time * 3.2) > 0.2;
  for (const l of s.lights) l.visible = on;
  for (let i = 0; i < 2; i++) {
    const a = s.arms[i];
    a.pivot.rotation.y = -a.side * tower.angle[i];
  }
}
