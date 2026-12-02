// Sky, haze, sun, coastline, ocean, clouds and image-based lighting.
//
// One analytic sky model (SKY_GLSL) is shared by the sky dome, the ocean's
// reflections, the haze (fog) on every material and the reflection maps, so the
// horizon stays seamless from the pad to 16 km. With altitude the sky darkens
// toward navy, the horizon dips and thins, and the haze over the ground clears.
import * as THREE from 'three';
import { waterNormalTexture, cloudSprite, rng } from './textures.js';

export const COAST_X = 650;
// Morning launch: the sun sits low over the Gulf (east = +x), behind the follow camera.
export const SUN_DIR = new THREE.Vector3(0.62, 0.36, 0.5).normalize();
const SUN_COLOR = new THREE.Color(1.0, 0.93, 0.82);

// Coastline features shared with city.js (north = -Z, sea = +X).
export const PASS_Z = -5100;       // Brazos Santiago Pass, between Boca Chica and South Padre Island
export const LAGUNA_W0 = 1300;     // the island is this wide (m inland from the beach)...
export const LAGUNA_W1 = 6600;     // ...then Laguna Madre until the mainland at this distance
export const BROWNSVILLE = { x: -36000, z: 1500, r: 6500 };
export const PORT_ISABEL = { dx: 7600, z: -8200 };

/** Shoreline x for a given z (passes exactly through COAST_X at z = 0). */
export function shoreX(z) {
  return COAST_X + 70 * (Math.sin(z * 0.00042 + 0.6) - Math.sin(0.6)) + 35 * (Math.sin(z * 0.0013 + 2.1) - Math.sin(2.1)) + 14 * Math.sin(z * 0.004);
}

const v3 = (v) => `vec3(${v.x.toFixed(5)}, ${v.y.toFixed(5)}, ${v.z.toFixed(5)})`;
const c3 = (c) => `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`;

export const SKY_GLSL = /* glsl */`
  #define SUN_DIR ${v3(SUN_DIR)}
  #define SUN_COLOR ${c3(SUN_COLOR)}
  float shoreX(float z) {
    return ${COAST_X.toFixed(1)} + 70.0 * (sin(z * 0.00042 + 0.6) - sin(0.6)) + 35.0 * (sin(z * 0.0013 + 2.1) - sin(2.1)) + 14.0 * sin(z * 0.004);
  }
  vec3 horizonColor(float alt) {
    float h = clamp(alt / 18000.0, 0.0, 1.0);
    return mix(vec3(0.66, 0.75, 0.86), vec3(0.50, 0.66, 0.90), h);
  }
  // Linear HDR sky radiance toward dir, seen from altitude alt (m).
  vec3 skyColor(vec3 dir, float alt) {
    float h = clamp(alt / 18000.0, 0.0, 1.0);
    float dip = sqrt(2.0 * max(alt, 0.0) / 6371000.0);
    float e = dir.y + dip;
    vec3 zen = mix(vec3(0.13, 0.31, 0.68), vec3(0.010, 0.026, 0.10), pow(h, 0.65));
    vec3 hor = horizonColor(alt);
    float t = pow(clamp(e, 0.0, 1.0), mix(0.42, 0.22, h));
    vec3 col = mix(hor, zen, t);
    // thin bright band right at the horizon, sharper at altitude
    col += vec3(0.10, 0.12, 0.14) * exp(-abs(e) * mix(30.0, 140.0, h));
    // below the horizon: haze over the ground
    col = mix(col, hor * vec3(0.92, 0.94, 0.97), smoothstep(0.0, -0.02, e));
    float mu = max(dot(dir, SUN_DIR), 0.0);
    col += SUN_COLOR * (0.42 * pow(mu, 10.0) * (1.0 - 0.5 * h) + 0.14 * pow(mu, 3.0) + 2.0 * pow(mu, 300.0));
    col += SUN_COLOR * 40.0 * smoothstep(0.99985, 0.99993, mu);
    return col;
  }
`;

// ---- Haze on every built-in material: sun-aware fog, matched to the sky's horizon.
// The horizon colour is computed from the camera altitude here (same formula as
// horizonColor in SKY_GLSL), so it matches the sky whether the frame is rendered to
// the screen or into the post-processing buffer.
THREE.ShaderChunk.fog_pars_vertex = /* glsl */`
#ifdef USE_FOG
  varying float vFogDepth;
  varying vec3 vFogWorldDir;
#endif
`;
THREE.ShaderChunk.fog_vertex = /* glsl */`
#ifdef USE_FOG
  vFogDepth = - mvPosition.z;
  vFogWorldDir = (vec4(mvPosition.xyz, 0.0) * viewMatrix).xyz;
#endif
`;
THREE.ShaderChunk.fog_pars_fragment = /* glsl */`
#ifdef USE_FOG
  vec3 fogHorizonColor(float alt) {
    float h = clamp(alt / 18000.0, 0.0, 1.0);
    return mix(vec3(0.66, 0.75, 0.86), vec3(0.50, 0.66, 0.90), h);
  }
  uniform vec3 fogColor;
  varying float vFogDepth;
  varying vec3 vFogWorldDir;
  #ifdef FOG_EXP2
    uniform float fogDensity;
  #else
    uniform float fogNear;
    uniform float fogFar;
  #endif
#endif
`;
THREE.ShaderChunk.fog_fragment = /* glsl */`
#ifdef USE_FOG
  #ifdef FOG_EXP2
    float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
  #else
    float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
  #endif
  vec3 fogDirN = normalize( vFogWorldDir );
  float fogMu = max( dot( fogDirN, ${v3(SUN_DIR)} ), 0.0 );
  vec3 fogLin = fogHorizonColor( cameraPosition.y ) + ${c3(SUN_COLOR)} * ( 0.42 * pow( fogMu, 10.0 ) + 0.14 * pow( fogMu, 3.0 ) );
  #ifdef TONE_MAPPING
    fogLin = toneMapping( fogLin );
  #endif
  vec3 fogOut = linearToOutputTexel( vec4( fogLin, 1.0 ) ).rgb;
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogOut, fogFactor );
#endif
`;

function horizonColorJS(alt) {
  const h = Math.min(1, Math.max(0, alt / 18000));
  return new THREE.Color(0.66 + (0.50 - 0.66) * h, 0.75 + (0.66 - 0.75) * h, 0.86 + (0.90 - 0.86) * h);
}

const NOISE_GLSL = /* glsl */`
  float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x), mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = p * 2.03 + vec2(17.1, 9.3); a *= 0.5; } return s; }
`;

// ---------------------------------------------------------------- ground meshes

/**
 * Flat disc in the XZ plane with small triangles near the centre and large ones far out.
 * It is re-centred under the camera every frame (shaders use world position, so the
 * pattern stays put); one giant quad would lose depth precision near the viewer.
 */
function ringGeometry(rMax = 320000, rings = 56, segs = 96) {
  const pos = [0, 0, 0];
  const radii = [];
  for (let i = 1; i <= rings; i++) radii.push(Math.min(rMax, 6 * Math.pow(rMax / 6, i / rings)));
  for (const r of radii) for (let j = 0; j < segs; j++) { const a = (j / segs) * Math.PI * 2; pos.push(Math.cos(a) * r, 0, Math.sin(a) * r); }
  const idx = [];
  for (let j = 0; j < segs; j++) idx.push(0, 1 + ((j + 1) % segs), 1 + j);
  for (let i = 0; i < rings - 1; i++) {
    const a0 = 1 + i * segs, b0 = 1 + (i + 1) * segs;
    for (let j = 0; j < segs; j++) {
      const j1 = (j + 1) % segs;
      idx.push(a0 + j, a0 + j1, b0 + j, a0 + j1, b0 + j1, b0 + j);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(pos.length).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setIndex(idx);
  return g;
}

// ---------------------------------------------------------------- sky dome

function skyMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uAlt: { value: 0 } },
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() {
        vDir = normalize((modelMatrix * vec4(position, 0.0)).xyz);
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: /* glsl */`
      uniform float uAlt;
      varying vec3 vDir;
      ${SKY_GLSL}
      void main() {
        gl_FragColor = vec4(skyColor(normalize(vDir), uAlt), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
    fog: false,
  });
}

// ---------------------------------------------------------------- land

function landMaterial() {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 });
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLandW;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvLandW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vLandW;\n${NOISE_GLSL}\n${SKY_GLSL}\nfloat landWater;`)
      .replace('#include <color_fragment>', /* glsl */`
        #include <color_fragment>
        {
          vec2 p = vLandW.xz;
          float camD = length(cameraPosition - vLandW);
          float shore = shoreX(p.y);
          float dx = shore - p.x; // metres inland from the waterline
          if (dx < -0.5) discard;
          float big = fbm(p * 0.00022);
          float mid = fbm(p * 0.0021 + 3.0);
          float fine = vnoise(p * 0.09) * (1.0 - smoothstep(150.0, 900.0, camD));
          float grain = vnoise(p * 0.9) * (1.0 - smoothstep(20.0, 140.0, camD));
          vec3 sand = vec3(0.36, 0.31, 0.23);
          vec3 drySand = vec3(0.50, 0.45, 0.35);
          vec3 wetSand = vec3(0.22, 0.20, 0.16);
          vec3 scrub = vec3(0.12, 0.13, 0.075);
          vec3 grass = vec3(0.19, 0.20, 0.11);
          vec3 mud = vec3(0.26, 0.25, 0.21);
          vec3 salt = vec3(0.52, 0.51, 0.48);
          vec3 lagoon = vec3(0.035, 0.07, 0.085);
          // inland: scrub and grass patches over sandy soil
          float veg = smoothstep(0.36, 0.56, mid * 0.6 + big * 0.5 + fine * 0.15);
          vec3 col = mix(sand, mix(grass, scrub, smoothstep(0.4, 0.7, fine + mid * 0.3)), veg * 0.85);
          // tidal flats and salt pans further inland
          float flats = smoothstep(0.50, 0.58, big + 0.12 * mid) * smoothstep(900.0, 1800.0, dx);
          col = mix(col, mix(mud, salt, smoothstep(0.45, 0.7, mid)), flats);
          // South Bay style lagoon water with muddy margins
          float lagZone = smoothstep(2200.0, 3200.0, dx) * (1.0 - smoothstep(9000.0, 14000.0, dx));
          float lag = smoothstep(0.665, 0.69, big + 0.06 * mid) * lagZone;
          float margin = smoothstep(0.635, 0.665, big + 0.06 * mid) * lagZone;
          col = mix(col, wetSand * 1.1, margin * (1.0 - lag));
          col = mix(col, lagoon, lag);
          // Laguna Madre behind South Padre Island, and Brazos Santiago Pass
          float northOfPass = 1.0 - smoothstep(${PASS_Z.toFixed(1)} - 60.0, ${PASS_Z.toFixed(1)} + 60.0, p.y);
          float lagunaInner = smoothstep(${LAGUNA_W0.toFixed(1)} - 60.0, ${LAGUNA_W0.toFixed(1)} + 60.0, dx + mid * 90.0);
          float lagunaOuter = 1.0 - smoothstep(${LAGUNA_W1.toFixed(1)} - 120.0, ${LAGUNA_W1.toFixed(1)} + 120.0, dx + mid * 500.0);
          float laguna = northOfPass * lagunaInner * lagunaOuter;
          float pass = (1.0 - smoothstep(360.0, 460.0, abs(p.y - ${PASS_Z.toFixed(1)}) + mid * 60.0)) * lagunaOuter;
          float bay = max(laguna, pass);
          vec3 bayCol = mix(vec3(0.05, 0.13, 0.14), vec3(0.03, 0.08, 0.10), smoothstep(0.3, 0.7, mid));
          col = mix(col, bayCol, bay);
          landWater = max(lag, bay);
          // towns: Brownsville, Port Isabel, South Padre Island, Starbase village
          vec2 bq = (p - vec2(${BROWNSVILLE.x.toFixed(1)}, ${BROWNSVILLE.z.toFixed(1)})) * vec2(1.0, 1.25);
          float town = 1.0 - smoothstep(${(BROWNSVILLE.r * 0.75).toFixed(1)}, ${(BROWNSVILLE.r * 1.05).toFixed(1)}, length(bq) + mid * 900.0);
          vec2 pq = vec2(dx - ${PORT_ISABEL.dx.toFixed(1)} - 900.0, p.y - ${PORT_ISABEL.z.toFixed(1)});
          town = max(town, 1.0 - smoothstep(900.0, 1500.0, length(pq * vec2(0.8, 0.7))));
          float spi = step(p.y, ${(PASS_Z - 700).toFixed(1)}) * step(-16000.0, p.y) * smoothstep(180.0, 260.0, dx) * (1.0 - smoothstep(${(LAGUNA_W0 - 150).toFixed(1)}, ${(LAGUNA_W0 - 40).toFixed(1)}, dx));
          town = max(town, spi * 0.9);
          town = max(town, (1.0 - smoothstep(250.0, 420.0, length((p - vec2(-3650.0, 150.0)) * vec2(0.7, 1.3)))) * 0.8);
          town *= 1.0 - bay;
          vec2 grid = abs(fract(p / 110.0) - 0.5);
          float street = (1.0 - smoothstep(0.035, 0.06, min(grid.x, grid.y))) * (1.0 - smoothstep(6000.0, 26000.0, camD));
          vec3 townCol = mix(vec3(0.33, 0.32, 0.30), vec3(0.20, 0.23, 0.15), smoothstep(0.55, 0.8, fine + mid * 0.4));
          townCol = mix(townCol, vec3(0.17, 0.17, 0.17), street);
          col = mix(col, townCol, town);
          // beach: dune line, dry sand, wet sand at the waterline
          float duneVeg = smoothstep(150.0, 210.0, dx + mid * 40.0) * (1.0 - smoothstep(260.0, 340.0, dx));
          col = mix(col, mix(col, grass * 1.05, 0.6), duneVeg * 0.6);
          col = mix(col, drySand, (1.0 - smoothstep(110.0, 170.0, dx + mid * 30.0)));
          col = mix(col, sand * 0.9, (1.0 - smoothstep(18.0, 45.0, dx)));
          col = mix(col, wetSand, (1.0 - smoothstep(0.0, 16.0, dx)));
          // roads: Highway 4 inland from the pad, and the beach access
          float road = (1.0 - smoothstep(5.0, 6.5, abs(p.y - 120.0))) * step(p.x, -40.0);
          road = max(road, (1.0 - smoothstep(4.0, 5.5, abs(p.x + 150.0))) * step(-380.0, p.y) * step(p.y, 180.0));
          col = mix(col, vec3(0.20, 0.20, 0.19), road * (1.0 - smoothstep(4000.0, 9000.0, camD)));
          col *= 0.86 + 0.22 * fine + 0.12 * grain;
          diffuseColor.rgb = col;
        }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.14, landWater);');
  };
  return mat;
}

// ---------------------------------------------------------------- ocean

function oceanMaterial() {
  const normals = waterNormalTexture(21, 0.035);
  const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
    uTime: { value: 0 }, uAlt: { value: 0 }, uNormal: { value: null },
  }]);
  uniforms.uNormal.value = normals;
  return new THREE.ShaderMaterial({
    uniforms,
    fog: true,
    vertexShader: /* glsl */`
      varying vec3 vW;
      #include <fog_pars_vertex>
      void main() {
        vW = (modelMatrix * vec4(position, 1.0)).xyz;
        vec4 mvPosition = viewMatrix * vec4(vW, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime, uAlt;
      uniform sampler2D uNormal;
      varying vec3 vW;
      #include <fog_pars_fragment>
      ${NOISE_GLSL}
      ${SKY_GLSL}
      vec2 nrm(vec2 uv) { return texture2D(uNormal, uv).xy * 2.0 - 1.0; }
      void main() {
        vec2 p = vW.xz;
        float d = p.x - shoreX(p.y); // metres offshore
        if (d < -2.0) discard;
        float camD = length(cameraPosition - vW);
        vec2 n = nrm(p * 0.013 + vec2(uTime * 0.011, uTime * 0.004)) * 0.55
               + nrm(p * 0.051 + vec2(-uTime * 0.019, uTime * 0.013)) * 0.30
               + nrm(p * 0.0021 + vec2(uTime * 0.002, -uTime * 0.0015)) * 0.65;
        n *= mix(1.0, 0.18, smoothstep(300.0, 9000.0, camD));
        vec3 N = normalize(vec3(n.x, 1.0, n.y));
        vec3 V = normalize(cameraPosition - vW);
        vec3 R = reflect(-V, N);
        R.y = abs(R.y);
        float F = 0.02 + 0.98 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
        vec3 sky = skyColor(R, uAlt);
        vec3 deep = vec3(0.010, 0.040, 0.058);
        vec3 shallow = vec3(0.035, 0.15, 0.15);
        vec3 water = mix(shallow, deep, smoothstep(0.0, 500.0, d));
        water *= 0.55 + 0.45 * SUN_DIR.y;
        vec3 col = mix(water, sky, F);
        float rs = max(dot(R, SUN_DIR), 0.0);
        col += SUN_COLOR * (pow(rs, 900.0) * 40.0 + pow(rs, 90.0) * 1.2) * mix(1.0, 0.6, smoothstep(2000.0, 20000.0, camD));
        // surf: breaking lines near the beach
        float wave = sin(d * 0.28 - uTime * 1.1 + vnoise(p * 0.02) * 5.0);
        float surf = smoothstep(0.6, 1.0, wave) * (1.0 - smoothstep(10.0, 120.0, d));
        surf += (1.0 - smoothstep(0.0, 9.0, d)) * (0.55 + 0.45 * vnoise(p * 0.15 + uTime * 0.3));
        surf *= 1.0 - smoothstep(3000.0, 9000.0, camD);
        col = mix(col, vec3(0.80, 0.83, 0.84) * (0.6 + 0.4 * SUN_DIR.y), clamp(surf, 0.0, 1.0) * 0.8);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
}

// ---------------------------------------------------------------- clouds

function buildClouds() {
  const r = rng(404);
  const puffs = [];
  // Fair-weather cumulus over the Gulf and inland, kept clear of the return corridor.
  for (let c = 0; c < 70; c++) {
    let x, z;
    for (let tries = 0; tries < 20; tries++) {
      const a = r() * Math.PI * 2, d = 7000 + r() * 42000;
      x = Math.cos(a) * d; z = Math.sin(a) * d;
      const corridor = Math.abs(z) < 3500 && x > -2500 && x < 9000;
      if (!corridor) break;
    }
    const y = 1700 + r() * 700;
    const size = 600 + r() * 1100;
    const n = 4 + Math.floor(r() * 5);
    for (let i = 0; i < n; i++) {
      const ox = (r() - 0.5) * size * 1.5, oz = (r() - 0.5) * size * 1.5, oy = r() * size * 0.25;
      const s = size * (0.7 + r() * 0.6);
      const lit = 0.75 + 0.25 * Math.max(-1, Math.min(1, (ox * SUN_DIR.x + oz * SUN_DIR.z) / (size * 0.75)));
      puffs.push([x + ox, y + oy, z + oz, s, Math.min(1, lit), r()]);
    }
  }
  const quad = new THREE.PlaneGeometry(1, 1);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = quad.index;
  geo.setAttribute('position', quad.getAttribute('position'));
  geo.setAttribute('uv', quad.getAttribute('uv'));
  const off = new Float32Array(puffs.length * 4);
  const extra = new Float32Array(puffs.length * 2);
  puffs.forEach((p, i) => { off.set([p[0], p[1], p[2], p[3]], i * 4); extra.set([p[4], p[5]], i * 2); });
  geo.setAttribute('aOff', new THREE.InstancedBufferAttribute(off, 4));
  geo.setAttribute('aExtra', new THREE.InstancedBufferAttribute(extra, 2));
  geo.instanceCount = puffs.length;
  const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uMap: { value: null }, uAlt: { value: 0 } }]);
  uniforms.uMap.value = cloudSprite(77);
  const mat = new THREE.ShaderMaterial({
    uniforms,
    fog: true,
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */`
      attribute vec4 aOff; attribute vec2 aExtra;
      varying vec2 vUv; varying float vLit;
      #include <fog_pars_vertex>
      void main() {
        vUv = uv; vLit = aExtra.x;
        // upright billboard: faces the camera but keeps the flat base horizontal
        vec3 toCam = cameraPosition - aOff.xyz;
        vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), toCam));
        float flip = aExtra.y > 0.5 ? 1.0 : -1.0;
        vec3 wp = aOff.xyz + right * position.x * aOff.w * 1.6 * flip + vec3(0.0, 1.0, 0.0) * position.y * aOff.w * 0.8;
        vec4 mvPosition = viewMatrix * vec4(wp, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D uMap;
      varying vec2 vUv; varying float vLit;
      #include <fog_pars_fragment>
      void main() {
        vec4 t = texture2D(uMap, vUv);
        float a = t.a * 0.95;
        if (a < 0.02) discard;
        vec3 shade = mix(vec3(0.46, 0.52, 0.62), vec3(1.30, 1.25, 1.17), clamp(t.r * vLit, 0.0, 1.0));
        gl_FragColor = vec4(shade, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  return mesh;
}

// ---------------------------------------------------------------- environment maps

function buildEnvMaps(renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const levels = [0, 3000, 7000, 12000, 18000];
  const maps = levels.map((alt) => {
    const sc = new THREE.Scene();
    const dome = new THREE.Mesh(new THREE.SphereGeometry(1000, 48, 24), skyMaterial());
    dome.material.uniforms.uAlt.value = alt;
    dome.material.depthTest = false;
    sc.add(dome);
    const haze = horizonColorJS(alt);
    const k = Math.min(1, alt / 12000) * 0.7;
    const landCol = new THREE.Color(0.30, 0.27, 0.20).lerp(haze, k);
    const seaCol = new THREE.Color(0.05, 0.10, 0.14).lerp(haze, k);
    const land = new THREE.Mesh(new THREE.CircleGeometry(3000, 48, Math.PI / 2, Math.PI), new THREE.MeshBasicMaterial({ color: landCol }));
    const sea = new THREE.Mesh(new THREE.CircleGeometry(3000, 48, -Math.PI / 2, Math.PI), new THREE.MeshBasicMaterial({ color: seaCol }));
    for (const m of [land, sea]) { m.rotation.x = -Math.PI / 2; m.position.y = -60; sc.add(m); }
    const rt = pmrem.fromScene(sc, 0.015);
    return { alt, tex: rt.texture };
  });
  pmrem.dispose();
  return maps;
}

// ---------------------------------------------------------------- build / update

export function buildEnvironment(scene, renderer, { mobile = false } = {}) {
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), skyMaterial());
  sky.scale.setScalar(300000);
  sky.frustumCulled = false;
  sky.renderOrder = -10;
  scene.add(sky);

  const envMaps = buildEnvMaps(renderer);
  scene.environment = envMaps[0].tex;
  scene.environmentIntensity = 0.55; // sky fill; metals get their reflections back via envMapIntensity

  const sun = new THREE.DirectionalLight(SUN_COLOR, 5.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(mobile ? 1024 : 2048, mobile ? 1024 : 2048);
  const sc = sun.shadow.camera;
  sc.left = -140; sc.right = 140; sc.top = 140; sc.bottom = -140; sc.near = 10; sc.far = 1800;
  sun.shadow.bias = -0.00025;
  sun.shadow.normalBias = 0.35;
  scene.add(sun);
  scene.add(sun.target);
  const hemi = new THREE.HemisphereLight(0xbcd2ea, 0x6d604a, 0.08);
  scene.add(hemi);

  scene.fog = new THREE.FogExp2(horizonColorJS(0), 0.000028);

  // Land: a huge plane; the shader paints the coast and cuts away the sea side.
  const ground = ringGeometry();
  const land = new THREE.Mesh(ground, landMaterial());
  land.receiveShadow = true;
  land.frustumCulled = false;
  scene.add(land);

  const ocean = new THREE.Mesh(ground, oceanMaterial());
  ocean.position.y = -0.6;
  ocean.frustumCulled = false;
  scene.add(ocean);

  const clouds = buildClouds();
  scene.add(clouds);

  return { sky, sun, hemi, land, ocean, clouds, envMaps, envIdx: 0, scene, shadowSpan: 140 };
}

/**
 * Per-frame update. focus: what the shadow map should centre on; span: half-size
 * of the shadow frustum (metres); camPos: camera position.
 */
export function updateEnvironment(env, focus, time, camPos, span = 140) {
  const d = SUN_DIR;
  env.sun.position.set(focus.x + d.x * 700, focus.y + d.y * 700, focus.z + d.z * 700);
  env.sun.target.position.set(focus.x, focus.y, focus.z);
  if (Math.abs(span - env.shadowSpan) > 1) {
    const sc = env.sun.shadow.camera;
    sc.left = -span; sc.right = span; sc.top = span; sc.bottom = -span;
    sc.updateProjectionMatrix();
    env.shadowSpan = span;
  }
  const alt = Math.max(0, camPos.y);
  env.sky.position.copy(camPos);
  // keep the ground rings centred under the camera (snapped so vertices don't swim)
  const sx = Math.round(camPos.x / 4) * 4, sz = Math.round(camPos.z / 4) * 4;
  env.land.position.set(sx, 0, sz);
  env.ocean.position.set(sx, -0.6, sz);
  env.sky.material.uniforms.uAlt.value = alt;
  env.ocean.material.uniforms.uTime.value = time;
  env.ocean.material.uniforms.uAlt.value = alt;
  // Haze: thick along the ground near sea level, clearing as the camera climbs.
  const k = Math.min(1, alt / 15000);
  env.scene.fog.density = 0.000030 * (1 - 0.55 * k);
  env.scene.fog.color.copy(horizonColorJS(alt));
  // Brighter, whiter light above the haze.
  env.sun.intensity = 5.2 + 1.2 * k;
  env.hemi.intensity = 0.08;
  // Reflection maps per altitude band (with hysteresis so they don't flicker).
  const maps = env.envMaps;
  let i = env.envIdx;
  while (i < maps.length - 1 && alt > maps[i + 1].alt + 300) i++;
  while (i > 0 && alt < maps[i].alt - 300) i--;
  if (i !== env.envIdx) { env.envIdx = i; env.scene.environment = maps[i].tex; }
}
