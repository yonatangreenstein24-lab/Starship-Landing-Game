// Towns around Starbase, laid out like the real coast (north = -Z, east/sea = +X):
// - South Padre Island: high-rise condos and hotels along the beach, across Brazos
//   Santiago Pass 5-15 km north of the pad (the skyline behind the tower in webcasts),
//   with low-rise blocks behind them.
// - Port Isabel and Laguna Vista on the mainland across Laguna Madre, the lighthouse
//   and the Queen Isabella Causeway.
// - Starbase village a few km inland along Highway 4.
// - Brownsville and Matamoros either side of the Rio Grande, ~35 km inland:
//   neighbourhoods of pitched-roof houses, commercial strips and two downtowns.
// Placement follows the painted land-cover map (terrain.js), so buildings sit on
// built-up ground and stay off roads and water. Three instanced meshes (houses with
// gable roofs, flat-roofed blocks, towers) share one facade shader with procedural
// windows; roof colours vary per building.
import * as THREE from 'three';
import { shoreX, PASS_Z, LAGUNA_W0, BROWNSVILLE, PORT_ISABEL } from './environment.js';
import { MATAMOROS } from './terrain.js';
import { rng } from './textures.js';

function facadeMaterial(kind) {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78, metalness: 0.04 });
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBW; varying vec3 vBN; varying float vSeed; varying vec3 vLocal;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 bw = vec4(transformed, 1.0);
        vSeed = 0.0;
        #ifdef USE_INSTANCING
          bw = instanceMatrix * bw;
          vSeed = fract(sin(dot(instanceMatrix[3].xz, vec2(12.9898, 78.233))) * 43758.5453);
        #endif
        vLocal = transformed;
        vBW = (modelMatrix * bw).xyz;
        vBN = (vec4(transformedNormal, 0.0) * viewMatrix).xyz;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBW; varying vec3 vBN; varying float vSeed; varying vec3 vLocal;\nfloat bGlass;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          vec3 n = normalize(vBN);
          bGlass = 0.0;
          float camD = length(cameraPosition - vBW);
          float far = smoothstep(2000.0, 9000.0, camD);
          if (abs(n.y) < 0.5) {
            float along = abs(n.x) > abs(n.z) ? vBW.z : vBW.x;
            float bay = ${kind === 'tower' ? '3.4' : '2.9'};
            vec2 g = vec2(along / bay, (vBW.y - 0.4) / 3.2);
            vec2 f = fract(g);
            float win = step(0.2, f.x) * step(f.x, 0.84) * step(0.3, f.y) * step(f.y, 0.82) * step(0.9, vBW.y);
            ${kind === 'tower' ? `
            // balcony bands on the condo towers, glass curtain walls on some
            float band = step(0.86, f.y);
            diffuseColor.rgb *= 1.0 - 0.25 * band;
            if (vSeed > 0.7) { win = max(win, 0.85 * step(0.12, f.x) * step(f.x, 0.95) * step(0.2, f.y)); }` : ''}
            ${kind === 'house' ? 'win *= step(0.55, fract(g.x * 0.37 + vSeed * 3.0)) + step(f.y, -1.0);' : ''}
            win *= 1.0 - far;
            bGlass = win;
            vec3 glass = mix(vec3(0.05, 0.07, 0.09), vec3(0.16, 0.22, 0.28), step(0.5, fract(vSeed * 13.0)));
            diffuseColor.rgb = mix(diffuseColor.rgb, glass, win * 0.9);
            diffuseColor.rgb *= mix(1.0, 0.8, far);
            // ground-level grime
            diffuseColor.rgb *= 0.86 + 0.14 * smoothstep(0.0, 2.5, vBW.y);
          } else {
            ${kind === 'house' ? `
            float pr = fract(vSeed * 7.31);
            vec3 roof = pr < 0.35 ? vec3(0.16, 0.16, 0.16) : pr < 0.55 ? vec3(0.30, 0.25, 0.19) : pr < 0.72 ? vec3(0.36, 0.13, 0.06) : pr < 0.88 ? vec3(0.45, 0.45, 0.43) : vec3(0.09, 0.08, 0.07);
            diffuseColor.rgb = roof * (0.9 + 0.2 * fract(vSeed * 91.0));` : `
            // flat roofs: light membrane or gravel, with a darker parapet edge and plant boxes
            vec3 roof = mix(vec3(0.38, 0.38, 0.37), vec3(0.62, 0.62, 0.60), step(0.4, fract(vSeed * 5.7)));
            vec2 rl = abs(vLocal.xz) * 2.0;
            float edge = step(0.94, max(rl.x, rl.y));
            float unit = step(0.85, fract(vSeed * 31.0 + floor(vLocal.x * 4.0 + 2.0) * 0.37)) * step(max(rl.x, rl.y), 0.6);
            diffuseColor.rgb = roof * (1.0 - 0.35 * edge) * (1.0 - 0.25 * unit);`}
          }
        }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.1, bGlass);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, 0.55, bGlass);');
  };
  mat.customProgramCacheKey = () => 'facade-' + kind;
  return mat;
}

// Unit house: walls 0..0.62 high, gable roof to 1.0, ridge along X. Centred in XZ.
function houseGeometry() {
  const walls = new THREE.BoxGeometry(1, 0.62, 1).toNonIndexed();
  walls.translate(0, 0.31, 0);
  const roof = new THREE.BufferGeometry();
  const o = 0.06; // eaves overhang
  const A = [-0.5 - o, 0.6, -0.5 - o], B = [0.5 + o, 0.6, -0.5 - o], C = [0.5 + o, 0.6, 0.5 + o], D = [-0.5 - o, 0.6, 0.5 + o];
  const R0 = [-0.5 - o, 1, 0], R1 = [0.5 + o, 1, 0];
  const E0 = [-0.5, 0.6, -0.5], E1 = [-0.5, 0.6, 0.5], E2 = [0.5, 0.6, -0.5], E3 = [0.5, 0.6, 0.5];
  const G0 = [-0.5, 1, 0], G1 = [0.5, 1, 0];
  const tris = [A, R0, R1, A, R1, B, D, C, R1, D, R1, R0, // slopes
    E0, E1, G0, E2, G1, E3]; // gable ends
  roof.setAttribute('position', new THREE.Float32BufferAttribute(tris.flat(), 3));
  roof.computeVertexNormals();
  const merged = new THREE.BufferGeometry();
  const pa = walls.getAttribute('position').array, na = walls.getAttribute('normal').array;
  const pb = roof.getAttribute('position').array, nb = roof.getAttribute('normal').array;
  const pos = new Float32Array(pa.length + pb.length), nor = new Float32Array(na.length + nb.length);
  pos.set(pa); pos.set(pb, pa.length); nor.set(na); nor.set(nb, na.length);
  merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  return merged;
}

function boxGeometry() {
  const g = new THREE.BoxGeometry(1, 1, 1);
  g.translate(0, 0.5, 0);
  return g;
}

const WALLS = [0xd9d2c4, 0xcfc6b5, 0xbfc4c6, 0xd8c8ae, 0xc8d0cf, 0xb3ab9d, 0xe0dfd9, 0xcdbb9c, 0x9aa1a5, 0xc9b49a, 0xa89a88];
const CONDO = [0xe6e2d8, 0xd9d4c6, 0xc5cdd2, 0xe3d3bb, 0xcfdade, 0xf0eee8, 0xd6c3a8, 0x9fb4c2];

export function buildCity(scene, maps, { mobile = false } = {}) {
  const r = rng(2026);
  const pick = (arr) => arr[Math.floor(r() * arr.length)];
  const lists = { house: [], block: [], tower: [] }; // [x, z, w, d, h, ry, hex]
  const add = (kind, x, z, w, d, h, ry, hex) => lists[kind].push([x, z, w, d, h, ry, hex]);
  const built = (x, z) => (maps ? maps.sampleFar(x, z) : [0.5, 0, 0]);
  const okBuilt = (m) => m[0] > 0.26 && m[2] < 0.3 && Math.abs(m[1] - 0.5) > 0.2;

  // South Padre Island: beachfront towers, then low-rise blocks and houses behind them.
  for (let z = PASS_Z - 900; z > -16500; z -= 45 + r() * 60) {
    const shore = shoreX(z);
    const north = Math.min(1, (PASS_Z - 900 - z) / 2500);
    if (r() < 0.8) {
      const tall = r() < 0.6 * north + 0.2;
      const h = tall ? 50 + r() * 100 : 14 + r() * 26;
      add('tower', shore - 160 - r() * 80, z, 22 + r() * 30, 16 + r() * 18, h, (r() - 0.5) * 0.12, pick(CONDO));
    }
    for (let k = 0; k < 5; k++) {
      const x = shore - 300 - r() * 900, zz = z + (r() - 0.5) * 50;
      if (r() < 0.25) add('block', x, zz, 18 + r() * 30, 14 + r() * 24, 5 + r() * 9, 0, pick(WALLS));
      else add('house', x, zz, 9 + r() * 5, 11 + r() * 5, 5 + r() * 3, Math.round(r()) * Math.PI / 2, pick(WALLS));
    }
  }
  // Mainland towns and the village: houses on their blocks, some commercial.
  const townArea = (cx, cz, rx, rz, n, { blockShare = 0.12 } = {}) => {
    for (let i = 0; i < n; i++) {
      const x = cx + (r() * 2 - 1) * rx, z = cz + (r() * 2 - 1) * rz;
      const m = built(x, z);
      if (!okBuilt(m)) continue;
      // keep off the shader's streets (128 x 96 m blocks with 12 m streets)
      const bx = ((x % 128) + 128) % 128, bz = ((z % 96) + 96) % 96;
      if (bx < 10 || bx > 118 || bz < 10 || bz > 86) continue;
      const row = bz < 48 ? 22 : 74;
      if (m[0] > 0.8) {
        if (m[0] > 0.97 && r() < 0.5) add('tower', x, z, 20 + r() * 30, 20 + r() * 30, 25 + r() * 75, 0, pick(CONDO));
        else add('block', x, z - (z % 96) + 48, 40 + r() * 60, 30 + r() * 40, 6 + r() * 9, 0, pick(WALLS));
      } else if (r() < blockShare) add('block', x, z, 16 + r() * 22, 14 + r() * 18, 4.5 + r() * 5, 0, pick(WALLS));
      else add('house', x, z - bz + row, 10 + r() * 5, 10 + r() * 6, 4.6 + r() * 2.2, 0, pick(WALLS));
    }
  };
  const piX = shoreX(PORT_ISABEL.z) - PORT_ISABEL.dx - 900;
  const N = mobile ? 0.35 : 1;
  townArea(piX, PORT_ISABEL.z, 1500, 1800, 5000 * N);
  townArea(piX - 500, PORT_ISABEL.z - 3600, 1100, 1200, 1800 * N);
  townArea(-30500, -9000, 2000, 1800, 1500 * N);
  townArea(-3650, 150, 500, 330, 700, { blockShare: 0.05 });
  townArea(BROWNSVILLE.x, BROWNSVILLE.z - 1500, 11000, 10000, 26000 * N, { blockShare: 0.15 });
  townArea(MATAMOROS.x, MATAMOROS.z, 12000, 9000, 22000 * N, { blockShare: 0.2 });

  const meshes = [];
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), e = new THREE.Euler();
  const c = new THREE.Color();
  for (const [kind, geo] of [['house', houseGeometry()], ['block', boxGeometry()], ['tower', boxGeometry()]]) {
    const list = lists[kind];
    if (!list.length) continue;
    const mesh = new THREE.InstancedMesh(geo, facadeMaterial(kind), list.length);
    list.forEach(([x, z, w, d, h, ry, hex], i) => {
      m.compose(p.set(x, 0, z), q.setFromEuler(e.set(0, ry, 0)), s.set(w, h, d));
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, c.setHex(hex));
    });
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    scene.add(mesh);
    meshes.push(mesh);
  }

  // Port Isabel lighthouse and the Queen Isabella Causeway across Laguna Madre.
  const extras = new THREE.Group();
  const white = new THREE.MeshStandardMaterial({ color: 0xf4f4f0, roughness: 0.6 });
  const lz = PORT_ISABEL.z + 300, lx = shoreX(lz) - PORT_ISABEL.dx + 150;
  const light = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 3.4, 25, 16), white);
  light.position.set(lx, 12.5, lz);
  const lamp = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.6, 3, 12), new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.4 }));
  lamp.position.set(lx, 26.5, lz);
  extras.add(light, lamp);
  const cz = PORT_ISABEL.z - 400;
  const x0 = shoreX(cz) - PORT_ISABEL.dx + 200, x1 = shoreX(cz) - LAGUNA_W0 + 100;
  const deck = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, 1.6, 14), new THREE.MeshStandardMaterial({ color: 0xc9c7c0, roughness: 0.8 }));
  deck.position.set((x0 + x1) / 2, 9, cz);
  extras.add(deck);
  const piers = new THREE.InstancedMesh(new THREE.BoxGeometry(3, 9, 10), white, Math.floor((x1 - x0) / 60));
  for (let i = 0; i < piers.count; i++) { m.makeTranslation(x0 + 30 + i * 60, 4.2, cz); piers.setMatrixAt(i, m); }
  extras.add(piers);
  scene.add(extras);
  const group = new THREE.Group();
  for (const mesh of meshes) { scene.remove(mesh); group.add(mesh); }
  scene.add(group);
  return { mesh: group, extras, count: meshes.reduce((a, b) => a + b.count, 0) };
}
