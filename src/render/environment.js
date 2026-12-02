// Sky, sun, coastline, ocean and image-based lighting.
import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { Water } from 'three/examples/jsm/objects/Water.js';
import { groundTexture, waterNormalTexture, macroTexture, cloudTexture } from './textures.js';

export const COAST_X = 650;

export function buildEnvironment(scene, renderer, { mobile = false } = {}) {
  // Morning launch: the sun sits low over the Gulf (east = +x), behind the follow camera.
  const sunDir = new THREE.Vector3(0.62, 0.34, 0.5).normalize();

  const sky = new Sky();
  sky.scale.setScalar(450000);
  const u = sky.material.uniforms;
  u.turbidity.value = 3.2;
  u.rayleigh.value = 1.9;
  u.mieCoefficient.value = 0.0035;
  u.mieDirectionalG.value = 0.82;
  u.sunPosition.value.copy(sunDir);
  scene.add(sky);

  // Image-based lighting from the sky
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const envSky = new Sky();
  envSky.scale.setScalar(1000);
  envSky.material.uniforms.turbidity.value = 3.2;
  envSky.material.uniforms.rayleigh.value = 1.9;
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
  sun.shadow.mapSize.set(mobile ? 1024 : 2048, mobile ? 1024 : 2048);
  const sc = sun.shadow.camera;
  sc.left = -130; sc.right = 130; sc.top = 130; sc.bottom = -130; sc.near = 10; sc.far = 1600;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.6;
  scene.add(sun);
  scene.add(sun.target);
  const hemi = new THREE.HemisphereLight(0xbcd4ec, 0x7a6a52, 0.55);
  scene.add(hemi);

  scene.fog = new THREE.FogExp2(0xb9cbdc, 0.000018);

  // Land (west of the coast). Detail texture up close, a macro map breaks up tiling
  // and paints tidal flats when seen from altitude.
  const gtex = groundTexture();
  const macro = macroTexture();
  const groundMat = new THREE.MeshStandardMaterial({ map: gtex, roughness: 1, metalness: 0, color: 0xffffff });
  groundMat.onBeforeCompile = (sh) => {
    sh.uniforms.uMacro = { value: macro };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWorldPosG;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWorldPosG = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uMacro;\nvarying vec3 vWorldPosG;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec4 m1 = texture2D(uMacro, vWorldPosG.xz / 5200.0);
        vec4 m2 = texture2D(uMacro, vWorldPosG.xz / 1300.0 + 0.37);
        float bright = mix(0.78, 1.18, m1.r * 0.7 + m2.r * 0.3);
        diffuseColor.rgb *= bright;
        float wet = smoothstep(0.35, 0.75, m1.g) * smoothstep(300.0, 900.0, length(vWorldPosG.xz));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.30, 0.34, 0.31), wet * 0.75);
        float shoreWet = smoothstep(0.55, 0.8, m2.g) * 0.4;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.40, 0.33), shoreWet);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.35, smoothstep(0.35, 0.75, texture2D(uMacro, vWorldPosG.xz / 5200.0).g) * 0.8);`);
  };
  const landW = 200000;
  const land = new THREE.Mesh(new THREE.PlaneGeometry(landW, 260000, 1, 1), groundMat);
  land.rotation.x = -Math.PI / 2;
  land.position.set(COAST_X - landW / 2, 0, 0);
  land.receiveShadow = true;
  scene.add(land);
  gtex.repeat.set(landW / 160, 260000 / 160);
  // Beach strip and wet sand
  const beach = new THREE.Mesh(new THREE.PlaneGeometry(130, 260000), new THREE.MeshStandardMaterial({ color: 0xd8c8a2, roughness: 0.95 }));
  beach.rotation.x = -Math.PI / 2; beach.position.set(COAST_X - 55, 0.03, 0);
  beach.receiveShadow = true;
  scene.add(beach);
  const wet = new THREE.Mesh(new THREE.PlaneGeometry(26, 260000), new THREE.MeshStandardMaterial({ color: 0x9c8e70, roughness: 0.4, metalness: 0.1 }));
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
  const waterGeo = new THREE.PlaneGeometry(300000, 300000);
  let water;
  if (mobile) {
    // Phones: a shaded sea that reflects the sky map instead of re-rendering the scene.
    const nrm = waterNormalTexture();
    nrm.repeat.set(1500, 1500);
    water = new THREE.Mesh(waterGeo, new THREE.MeshStandardMaterial({
      color: 0x0f3f50, roughness: 0.18, metalness: 0.1, normalMap: nrm, normalScale: new THREE.Vector2(0.35, 0.35), envMapIntensity: 0.9,
    }));
  } else {
    water = new Water(waterGeo, {
      textureWidth: 512,
      textureHeight: 512,
      waterNormals: (() => { const t = waterNormalTexture(); t.repeat.set(1, 1); return t; })(),
      sunDirection: sunDir.clone(),
      sunColor: 0xfff2dd,
      waterColor: 0x0d3a4a,
      distortionScale: 1.1,
      fog: true,
      alpha: 1.0,
    });
    water.material.uniforms.size.value = 0.7;
  }
  water.rotation.x = -Math.PI / 2;
  water.position.set(COAST_X + 150000, -0.2, 0);
  scene.add(water);

  // Scattered cumulus around 1.8-3 km and a few high wisps: altitude and speed cues.
  const clouds = new THREE.Group();
  const ctexs = [cloudTexture(9), cloudTexture(23), cloudTexture(41)];
  let seed = 4242;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 70; i++) {
    const mat = new THREE.SpriteMaterial({ map: ctexs[i % 3], transparent: true, depthWrite: false, fog: true, opacity: 0.8 + rnd() * 0.2, color: 0xffffff });
    const sp = new THREE.Sprite(mat);
    const a = rnd() * Math.PI * 2, d = 600 + Math.pow(rnd(), 0.8) * 16000;
    const x = Math.cos(a) * d + 1500, z = Math.sin(a) * d;
    const w = 500 + rnd() * 900;
    sp.position.set(x, 1800 + rnd() * 1200, z);
    sp.scale.set(w, w * (0.42 + rnd() * 0.2), 1);
    clouds.add(sp);
  }
  for (let i = 0; i < 14; i++) {
    const mat = new THREE.SpriteMaterial({ map: ctexs[i % 3], transparent: true, depthWrite: false, fog: false, opacity: 0.35, color: 0xf4f8ff });
    const sp = new THREE.Sprite(mat);
    const a = rnd() * Math.PI * 2, d = 2000 + rnd() * 30000;
    sp.position.set(Math.cos(a) * d, 8500 + rnd() * 2500, Math.sin(a) * d);
    const w = 3000 + rnd() * 4000;
    sp.scale.set(w, w * 0.18, 1);
    clouds.add(sp);
  }
  scene.add(clouds);

  return { sky, sun, sunDir, water, hemi, clouds };
}

/** Keep the sun's shadow frustum centred on what the camera is looking at. */
export function updateEnvironment(env, focus, time, camY) {
  const d = env.sunDir;
  env.sun.position.set(focus.x + d.x * 600, focus.y + d.y * 600, focus.z + d.z * 600);
  env.sun.target.position.set(focus.x, focus.y, focus.z);
  if (env.water.material.uniforms && env.water.material.uniforms.time) env.water.material.uniforms.time.value = time * 0.6;
  else if (env.water.material.normalMap) env.water.material.normalMap.offset.set(time * 0.004, time * 0.002);
  // Thinner, bluer haze at altitude.
  const k = Math.min(1, Math.max(0, camY / 14000));
  env.sky.material.uniforms.rayleigh.value = 1.9 + k * 1.4;
}
