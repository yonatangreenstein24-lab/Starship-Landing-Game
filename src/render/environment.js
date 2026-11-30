// Sky, sun, coastline, ocean and image-based lighting.
import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { Water } from 'three/examples/jsm/objects/Water.js';
import { groundTexture, waterNormalTexture } from './textures.js';

export const COAST_X = 650;

export function buildEnvironment(scene, renderer) {
  // Morning launch: the sun sits low over the Gulf (east = +x), behind the follow camera.
  const sunDir = new THREE.Vector3(0.62, 0.34, 0.5).normalize();

  const sky = new Sky();
  sky.scale.setScalar(450000);
  const u = sky.material.uniforms;
  u.turbidity.value = 5.5;
  u.rayleigh.value = 1.35;
  u.mieCoefficient.value = 0.004;
  u.mieDirectionalG.value = 0.82;
  u.sunPosition.value.copy(sunDir);
  scene.add(sky);

  // Image-based lighting from the sky
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const envSky = new Sky();
  envSky.scale.setScalar(1000);
  Object.assign(envSky.material.uniforms.turbidity, { value: 5.5 });
  envSky.material.uniforms.rayleigh.value = 1.35;
  envSky.material.uniforms.mieCoefficient.value = 0.004;
  envSky.material.uniforms.mieDirectionalG.value = 0.82;
  envSky.material.uniforms.sunPosition.value.copy(sunDir);
  envScene.add(envSky);
  // a warm ground bounce so steel isn't lit by sky alone
  const groundDisc = new THREE.Mesh(new THREE.CircleGeometry(900, 32), new THREE.MeshBasicMaterial({ color: 0x8a7a60 }));
  groundDisc.rotation.x = -Math.PI / 2; groundDisc.position.y = -40;
  envScene.add(groundDisc);
  const envRT = pmrem.fromScene(envScene, 0.02);
  scene.environment = envRT.texture;

  const sun = new THREE.DirectionalLight(0xfff1dc, 3.2);
  sun.position.copy(sunDir).multiplyScalar(600);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera;
  sc.left = -130; sc.right = 130; sc.top = 130; sc.bottom = -130; sc.near = 10; sc.far = 1600;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.6;
  scene.add(sun);
  scene.add(sun.target);
  const hemi = new THREE.HemisphereLight(0xbcd4ec, 0x7a6a52, 0.55);
  scene.add(hemi);

  scene.fog = new THREE.FogExp2(0xc9d6e2, 0.000032);

  // Land (west of the coast)
  const gtex = groundTexture();
  const groundMat = new THREE.MeshStandardMaterial({ map: gtex, roughness: 1, metalness: 0, color: 0xffffff });
  const landW = 60000;
  const land = new THREE.Mesh(new THREE.PlaneGeometry(landW, 80000, 1, 1), groundMat);
  land.rotation.x = -Math.PI / 2;
  land.position.set(COAST_X - landW / 2, 0, 0);
  land.receiveShadow = true;
  scene.add(land);
  gtex.repeat.set(landW / 160, 80000 / 160);
  // Beach strip and wet sand
  const beach = new THREE.Mesh(new THREE.PlaneGeometry(130, 80000), new THREE.MeshStandardMaterial({ color: 0xd8c8a2, roughness: 0.95 }));
  beach.rotation.x = -Math.PI / 2; beach.position.set(COAST_X - 55, 0.03, 0);
  beach.receiveShadow = true;
  scene.add(beach);
  const wet = new THREE.Mesh(new THREE.PlaneGeometry(26, 80000), new THREE.MeshStandardMaterial({ color: 0x9c8e70, roughness: 0.4, metalness: 0.1 }));
  wet.rotation.x = -Math.PI / 2; wet.position.set(COAST_X + 4, 0.04, 0);
  scene.add(wet);
  // Dunes along the beach
  const duneMat = new THREE.MeshStandardMaterial({ color: 0xc8b48c, roughness: 1 });
  for (let i = -30; i <= 30; i++) {
    const d = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), duneMat);
    d.scale.set(30 + (i * 37 % 20), 4 + ((i * 13) % 5), 60 + ((i * 29) % 40));
    d.position.set(COAST_X - 140 + ((i * 17) % 30), 0, i * 140);
    d.receiveShadow = true;
    scene.add(d);
  }

  // Ocean
  const waterGeo = new THREE.PlaneGeometry(90000, 90000);
  const water = new Water(waterGeo, {
    textureWidth: 512,
    textureHeight: 512,
    waterNormals: (() => { const t = waterNormalTexture(); t.repeat.set(1, 1); return t; })(),
    sunDirection: sunDir.clone(),
    sunColor: 0xfff2dd,
    waterColor: 0x0d3a4a,
    distortionScale: 2.2,
    fog: true,
    alpha: 1.0,
  });
  water.rotation.x = -Math.PI / 2;
  water.position.set(COAST_X + 45000, -0.2, 0);
  water.material.uniforms.size.value = 6;
  scene.add(water);

  return { sky, sun, sunDir, water, hemi };
}

/** Keep the sun's shadow frustum centred on what the camera is looking at. */
export function updateEnvironment(env, focus, time, camY) {
  const d = env.sunDir;
  env.sun.position.set(focus.x + d.x * 600, focus.y + d.y * 600, focus.z + d.z * 600);
  env.sun.target.position.set(focus.x, focus.y, focus.z);
  env.water.material.uniforms.time.value = time * 0.6;
  // Thinner, bluer haze at altitude.
  const k = Math.min(1, Math.max(0, camY / 14000));
  env.sky.material.uniforms.rayleigh.value = 1.35 + k * 1.2;
}
