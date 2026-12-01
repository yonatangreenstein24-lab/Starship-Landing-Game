// Towns around Starbase, laid out like the real coast (north = -Z, east/sea = +X):
// - South Padre Island: high-rise condos and hotels along the barrier island's beach,
//   across Brazos Santiago Pass about 5-15 km north of the pad (the skyline seen behind
//   the tower in launch webcasts).
// - Port Isabel on the mainland across Laguna Madre, with its lighthouse and the
//   Queen Isabella Causeway to the island.
// - Starbase village (Boca Chica) a few km inland along Highway 4.
// - Brownsville about 35 km inland: low city blocks and a small downtown, seen from altitude.
// Buildings are one instanced mesh; facades get a procedural window grid in world space.
import * as THREE from 'three';
import { shoreX, PASS_Z, LAGUNA_W0, BROWNSVILLE, PORT_ISABEL } from './environment.js';
import { rng } from './textures.js';

function facadeMaterial() {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.75, metalness: 0.05 });
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBW; varying vec3 vBN;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 bw = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          bw = instanceMatrix * bw;
        #endif
        vBW = (modelMatrix * bw).xyz;
        vBN = (vec4(transformedNormal, 0.0) * viewMatrix).xyz;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBW; varying vec3 vBN;\nfloat bGlass;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          vec3 n = normalize(vBN);
          bGlass = 0.0;
          if (abs(n.y) < 0.5) {
            // floors every 3.2 m, window bays every 2.8 m along the facade
            float along = abs(n.x) > abs(n.z) ? vBW.z : vBW.x;
            vec2 g = vec2(along / 2.8, vBW.y / 3.2);
            vec2 f = fract(g);
            float win = step(0.18, f.x) * step(f.x, 0.86) * step(0.28, f.y) * step(f.y, 0.86) * step(4.0, vBW.y);
            float camD = length(cameraPosition - vBW);
            win *= 1.0 - smoothstep(2500.0, 9000.0, camD);
            bGlass = win;
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.06, 0.08, 0.10), win * 0.85);
            // far away, average the window grid into a slightly darker facade
            diffuseColor.rgb *= mix(1.0, 0.78, smoothstep(2500.0, 9000.0, camD));
          } else {
            diffuseColor.rgb *= 0.82; // roofs
          }
        }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.12, bGlass);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, 0.6, bGlass);');
  };
  mat.customProgramCacheKey = () => 'facade';
  return mat;
}

export function buildCity(scene) {
  const r = rng(2026);
  const list = []; // [x, z, w, d, h, ry, colorHex]
  const pastel = [0xe8e2d6, 0xd8d1c4, 0xc9ced2, 0xe6d6bf, 0xd4dde0, 0xbfb8ac, 0xeeeeea, 0xd9c9ae, 0x9ea7ad];
  const pick = (arr) => arr[Math.floor(r() * arr.length)];

  // South Padre Island: beachfront towers, then lower blocks behind them.
  for (let z = PASS_Z - 900; z > -15500; z -= 55 + r() * 70) {
    const shore = shoreX(z);
    const north = Math.min(1, (PASS_Z - 900 - z) / 2500); // towers thicken away from the pass
    if (r() < 0.75) {
      const tall = r() < 0.6 * north + 0.2;
      const h = tall ? 55 + r() * 95 : 16 + r() * 24;
      list.push([shore - 150 - r() * 90, z, 24 + r() * 28, 18 + r() * 18, h, (r() - 0.5) * 0.15, pick(pastel)]);
    }
    for (let k = 0; k < 3; k++) {
      if (r() < 0.6) list.push([shore - 300 - r() * 850, z + (r() - 0.5) * 60, 10 + r() * 18, 10 + r() * 16, 5 + r() * 9, 0, pick(pastel)]);
    }
  }
  // Port Isabel (mainland side of Laguna Madre)
  for (let i = 0; i < 170; i++) {
    const z = PORT_ISABEL.z + (r() - 0.5) * 2600;
    const x = shoreX(z) - PORT_ISABEL.dx - r() * 1800;
    list.push([x, z, 9 + r() * 14, 9 + r() * 14, 4 + r() * 8, 0, pick(pastel)]);
  }
  // Starbase village along Highway 4
  for (let i = 0; i < 70; i++) {
    const x = -3300 - r() * 700, z = 150 + (r() < 0.5 ? 1 : -1) * (30 + r() * 220);
    list.push([x, z, 9 + r() * 6, 12 + r() * 8, 4 + r() * 3, (r() - 0.5) * 0.2, pick(pastel)]);
  }
  // Brownsville: blocks on a street grid, a small downtown of taller buildings
  const B = BROWNSVILLE;
  for (let i = 0; i < 900; i++) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * B.r;
    const bx = Math.round((B.x + Math.cos(a) * d) / 110) * 110, bz = Math.round((B.z + Math.sin(a) * d * 0.8) / 110) * 110;
    const core = d < 900;
    const h = core ? 25 + r() * 70 : 5 + r() * 12;
    list.push([bx + (r() - 0.5) * 40, bz + (r() - 0.5) * 40, core ? 30 + r() * 30 : 25 + r() * 45, core ? 30 + r() * 30 : 25 + r() * 45, h, 0, pick(pastel)]);
  }

  const geo = new THREE.BoxGeometry(1, 1, 1);
  geo.translate(0, 0.5, 0);
  const mesh = new THREE.InstancedMesh(geo, facadeMaterial(), list.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), e = new THREE.Euler();
  const c = new THREE.Color();
  list.forEach(([x, z, w, d, h, ry, hex], i) => {
    m.compose(p.set(x, 0, z), q.setFromEuler(e.set(0, ry, 0)), s.set(w, h, d));
    mesh.setMatrixAt(i, m);
    mesh.setColorAt(i, c.setHex(hex));
  });
  mesh.frustumCulled = false;
  scene.add(mesh);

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
  return { mesh, extras, count: list.length };
}
