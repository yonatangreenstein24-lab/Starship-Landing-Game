// Small things around the launch site that give the ground scale and life:
// scrub bushes on the flats, power poles and wires along Highway 4 with traffic on it,
// palms in the village and at the production site, a big crawler crane at pad B,
// container stacks and office trailers. Placement reads the near land-cover mask so
// nothing lands on water, roads or pads.
import * as THREE from 'three';
import { highway4 } from './terrain.js';
import { shoreX } from './environment.js';
import { rng } from './textures.js';

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _e = new THREE.Euler();
const _c = new THREE.Color();

function instanced(geo, mat, items, { shadow = true } = {}) {
  const mesh = new THREE.InstancedMesh(geo, mat, items.length);
  items.forEach((it, i) => {
    _m.compose(_p.set(it.x, it.y || 0, it.z), _q.setFromEuler(_e.set(it.rx || 0, it.ry || 0, it.rz || 0)), _s.set(it.sx, it.sy, it.sz));
    mesh.setMatrixAt(i, _m);
    if (it.color !== undefined) mesh.setColorAt(i, _c.set(it.color));
  });
  mesh.castShadow = shadow;
  mesh.receiveShadow = true;
  return mesh;
}

// Lumpy low-poly bush: an icosahedron with jittered vertices, flat at the base.
function bushGeometry() {
  const g = new THREE.IcosahedronGeometry(0.5, 1);
  const pos = g.getAttribute('position');
  const r = rng(5);
  const key = (x, y, z) => `${x.toFixed(3)},${y.toFixed(3)},${z.toFixed(3)}`;
  const jit = new Map();
  for (let i = 0; i < pos.count; i++) {
    const k = key(pos.getX(i), pos.getY(i), pos.getZ(i));
    if (!jit.has(k)) jit.set(k, 0.8 + r() * 0.4);
    const j = jit.get(k);
    pos.setXYZ(i, pos.getX(i) * j, Math.max(-0.1, pos.getY(i) * j * 0.8), pos.getZ(i) * j);
  }
  g.translate(0, 0.1, 0);
  g.computeVertexNormals();
  return g;
}

function palmGeometry() {
  const trunk = new THREE.CylinderGeometry(0.14, 0.22, 1, 6).toNonIndexed();
  trunk.translate(0, 0.5, 0);
  const parts = [trunk];
  for (let i = 0; i < 7; i++) {
    const f = new THREE.PlaneGeometry(0.14, 0.6).toNonIndexed();
    f.translate(0, 0.3, 0);
    f.rotateX(1.1);
    f.rotateY((i / 7) * Math.PI * 2);
    f.translate(0, 1, 0);
    parts.push(f);
  }
  const n = parts.reduce((a, g) => a + g.getAttribute('position').count, 0);
  const pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
  let o = 0;
  parts.forEach((g, gi) => {
    const p = g.getAttribute('position').array;
    pos.set(p, o * 3);
    const c = gi === 0 ? [0.36, 0.30, 0.22] : [0.16, 0.26, 0.09];
    for (let i = 0; i < p.length / 3; i++) col.set(c, (o + i) * 3);
    o += p.length / 3;
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

export function buildProps(scene, maps, { mobile = false } = {}) {
  const group = new THREE.Group();
  const r = rng(808);
  const sample = maps ? maps.sampleNear : () => [0, 0, 0];
  const clear = (x, z) => {
    const m = sample(x, z);
    return m[0] < 0.1 && m[1] < 0.25 && m[2] < 0.2 && x < shoreX(z) - 160;
  };

  // ---- scrub bushes in clumps on the flats
  const bushes = [];
  const want = mobile ? 3500 : 11000;
  for (let tries = 0; bushes.length < want && tries < want * 6; tries++) {
    const a = r() * Math.PI * 2, d = 60 + Math.pow(r(), 0.7) * 1900;
    const cx = Math.cos(a) * d - 300, cz = Math.sin(a) * d;
    const n = 1 + Math.floor(r() * 6);
    for (let k = 0; k < n; k++) {
      const x = cx + (r() - 0.5) * 14, z = cz + (r() - 0.5) * 14;
      if (Math.hypot(x + 25, z) < 260 || !clear(x, z)) continue;
      const s = 0.8 + r() * r() * 3.2;
      const shade = 0.75 + r() * 0.5;
      bushes.push({ x, z, sx: s * (0.9 + r() * 0.5), sy: s * (0.6 + r() * 0.5), sz: s * (0.9 + r() * 0.5), ry: r() * 6.28,
        color: new THREE.Color(0.12 * shade, 0.15 * shade, 0.07 * shade).lerp(new THREE.Color(0.30, 0.27, 0.17), r() * r() * 0.8) });
    }
  }
  const bushMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, flatShading: true });
  const bushMesh = instanced(bushGeometry(), bushMat, bushes, { shadow: true });
  group.add(bushMesh);

  // ---- power poles and wires along Highway 4
  const road = highway4().filter((p) => p[0] > -4200 && p[0] < -260);
  const poles = [];
  const wirePts = [];
  let acc = 0, prev = null;
  for (let i = 1; i < road.length; i++) {
    const [ax, az] = road[i - 1], [bx, bz] = road[i];
    const seg = Math.hypot(bx - ax, bz - az);
    for (let t = 0; t < seg; t += 5) {
      acc += 5;
      if (acc < 55) continue;
      acc = 0;
      const k = t / seg;
      const x = ax + (bx - ax) * k, z = az + (bz - az) * k - 16;
      poles.push({ x, y: 5.5, z, sx: 0.28, sy: 11, sz: 0.28 });
      poles.push({ x, y: 10.6, z, sx: 0.2, sy: 0.2, sz: 2.6 });
      if (prev) {
        for (const off of [-1.1, 0, 1.1]) {
          const N = 8;
          for (let j = 0; j < N; j++) {
            const u0 = j / N, u1 = (j + 1) / N;
            const sag = (u) => 1.2 * 4 * u * (1 - u);
            wirePts.push(prev[0] + (x - prev[0]) * u0, 10.7 - sag(u0), prev[1] + (z - prev[1]) * u0 + off,
              prev[0] + (x - prev[0]) * u1, 10.7 - sag(u1), prev[1] + (z - prev[1]) * u1 + off);
          }
        }
      }
      prev = [x, z];
    }
  }
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x5b4b3a, roughness: 0.9 });
  group.add(instanced(new THREE.BoxGeometry(1, 1, 1), woodMat, poles));
  const wireGeo = new THREE.BufferGeometry();
  wireGeo.setAttribute('position', new THREE.Float32BufferAttribute(wirePts, 3));
  group.add(new THREE.LineSegments(wireGeo, new THREE.LineBasicMaterial({ color: 0x222222, transparent: true, opacity: 0.6 })));

  // ---- traffic on Highway 4 (two lanes, both directions)
  const full = highway4().filter((p) => p[0] > -9000);
  const lens = [0];
  for (let i = 1; i < full.length; i++) lens.push(lens[i - 1] + Math.hypot(full[i][0] - full[i - 1][0], full[i][1] - full[i - 1][1]));
  const total = lens[lens.length - 1];
  const carCols = [0xeeeeec, 0x1a1a1c, 0x8a8d91, 0xb7babd, 0x7a1d1b, 0x22406e, 0xdcd6c8, 0x3f4b3b, 0xffffff];
  const cars = [];
  const nCars = mobile ? 16 : 40;
  for (let i = 0; i < nCars; i++) {
    const truck = r() < 0.2;
    cars.push({ s: r() * total, dir: r() < 0.5 ? 1 : -1, v: (truck ? 22 : 27) + r() * 6, len: truck ? 12 : 4.6, h: truck ? 3.4 : 1.5, color: truck ? 0xd8d8d8 : carCols[Math.floor(r() * carCols.length)] });
  }
  const carGeo = new THREE.BoxGeometry(1, 1, 1); carGeo.translate(0, 0.5, 0);
  const carMesh = new THREE.InstancedMesh(carGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35, metalness: 0.5 }), cars.length);
  cars.forEach((c, i) => carMesh.setColorAt(i, _c.set(c.color)));
  carMesh.castShadow = true;
  carMesh.frustumCulled = false;
  group.add(carMesh);
  const at = (s) => {
    s = ((s % total) + total) % total;
    let i = 1;
    while (i < lens.length - 1 && lens[i] < s) i++;
    const k = (s - lens[i - 1]) / Math.max(1e-6, lens[i] - lens[i - 1]);
    const [ax, az] = full[i - 1], [bx, bz] = full[i];
    return [ax + (bx - ax) * k, az + (bz - az) * k, Math.atan2(bx - ax, bz - az)];
  };

  // ---- parked cars on the lots painted in the near map
  const parked = [];
  for (const [lx0, lz0, lx1, lz1, fill] of [[-520, 160, -360, 250, 0.75], [-330, -250, -260, -150, 0.5], [-2140, 560, -1960, 900, 0.85], [-3200, 600, -3040, 820, 0.8], [-2700, 220, -2300, 330, 0.7]]) {
    for (let x = lx0 + 3; x < lx1 - 3; x += 2.8) for (let z = lz0 + 3; z < lz1 - 3; z += 12) for (const dz of [0, 5.2]) {
      if (r() > fill * 0.9) continue;
      parked.push({ x: x + 0.95, y: 0, z: z + dz + 2.25, sx: 1.85, sy: 1.45, sz: 4.5, color: carCols[Math.floor(r() * carCols.length)] });
    }
  }
  if (parked.length) group.add(instanced(carGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35, metalness: 0.5 }), parked));

  // ---- palms in the village and around the production site offices
  const palms = [];
  for (let i = 0; i < 160; i++) {
    const vil = i < 110;
    const x = vil ? -3650 + (r() - 0.5) * 820 : -2150 + (r() - 0.5) * 120;
    const z = vil ? 150 + (r() - 0.5) * 500 : 450 + r() * 900;
    if (sample(x, z)[2] > 0.3) continue;
    const h = 7 + r() * 6;
    palms.push({ x, z, sx: h * 0.55, sy: h, sz: h * 0.55, ry: r() * 6.28, rx: (r() - 0.5) * 0.08 });
  }
  group.add(instanced(palmGeometry(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide }), palms));

  // ---- crawler crane at pad B: tracks, cab, and a long lattice boom
  const craneMat = new THREE.MeshStandardMaterial({ color: 0xe0b421, roughness: 0.55, metalness: 0.3 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x2a2b2d, roughness: 0.7, metalness: 0.4 });
  const crane = new THREE.Group();
  const tracks = new THREE.Mesh(new THREE.BoxGeometry(14, 2.4, 16), darkMat); tracks.position.y = 1.2;
  const cab = new THREE.Mesh(new THREE.BoxGeometry(10, 6, 12), craneMat); cab.position.set(-1, 5.4, 0);
  const counter = new THREE.Mesh(new THREE.BoxGeometry(5, 5, 11), darkMat); counter.position.set(-7, 5, 0);
  crane.add(tracks, cab, counter);
  const boomLen = 150, boomTilt = 0.32;
  const boom = new THREE.Group();
  boom.position.set(3, 7, 0);
  boom.rotation.z = -boomTilt; // lean toward +x from vertical
  const chord = new THREE.BoxGeometry(0.35, boomLen, 0.35);
  for (const [cx, cz] of [[-1.3, -1.3], [1.3, -1.3], [-1.3, 1.3], [1.3, 1.3]]) {
    const ch = new THREE.Mesh(chord, craneMat); ch.position.set(cx * (1 - 0.0), boomLen / 2, cz); boom.add(ch);
  }
  const lace = [];
  for (let y = 2; y < boomLen - 2; y += 3.2) for (const side of [0, 1, 2, 3]) {
    const a = side * Math.PI / 2;
    lace.push({ x: Math.cos(a) * 1.3, y: y + 1.6, z: Math.sin(a) * 1.3, sx: 0.12, sy: 4.0, sz: 0.12, rz: side % 2 ? 0 : 0.68, rx: side % 2 ? 0.68 : 0 });
  }
  boom.add(instanced(new THREE.BoxGeometry(1, 1, 1), craneMat, lace, { shadow: false }));
  crane.add(boom);
  const tip = new THREE.Vector3(3 + Math.sin(boomTilt) * boomLen, 7 + Math.cos(boomTilt) * boomLen, 0);
  const hook = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, tip.y - 20, 4), darkMat);
  hook.position.set(tip.x, (tip.y + 20) / 2, 0);
  const block = new THREE.Mesh(new THREE.BoxGeometry(1.4, 2.2, 1.4), craneMat); block.position.set(tip.x, 19, 0);
  crane.add(hook, block);
  crane.position.set(-180, 0, -470);
  crane.rotation.y = 2.2;
  crane.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  group.add(crane);

  // ---- container stacks and office trailers near the site
  const boxes = [];
  const ccols = [0x3b6fa8, 0xb8462f, 0xdedede, 0x2f6b4f, 0xc9a23a, 0x7a7f86];
  for (let i = 0; i < 46; i++) {
    const row = Math.floor(i / 12), col = i % 12;
    boxes.push({ x: -430 + col * 2.6, y: 1.3 + (i % 3 === 0 ? 2.6 : 0), z: -40 + row * 13, sx: 2.44, sy: 2.6, sz: 12.2, color: ccols[Math.floor(r() * ccols.length)] });
  }
  for (let i = 0; i < 14; i++) boxes.push({ x: -480 + (i % 7) * 4.2, y: 1.6, z: 110 + Math.floor(i / 7) * 18, sx: 3.6, sy: 3.2, sz: 15, color: 0xf2f2ee });
  group.add(instanced(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, metalness: 0.35 }), boxes));

  scene.add(group);

  return {
    group,
    update(time, dt) {
      for (let i = 0; i < cars.length; i++) {
        const c = cars[i];
        c.s += c.dir * c.v * dt;
        const [x, z, h] = at(c.s);
        const lane = c.dir * 2.0;
        _m.compose(_p.set(x + Math.cos(h) * lane, 0.1, z - Math.sin(h) * lane), _q.setFromEuler(_e.set(0, h, 0)), _s.set(1.9, c.h, c.len));
        carMesh.setMatrixAt(i, _m);
      }
      carMesh.instanceMatrix.needsUpdate = true;
    },
  };
}
