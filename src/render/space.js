// Earth seen from space, for the high-altitude shots (hot staging and boostback in the
// intro, Starship in orbit during the interlude). The globe uses NASA Blue Marble imagery
// and a global cloud map, oriented so Starbase, Texas is directly below the local scene.
//
// Scale trick: the Earth is drawn at 1/100 size around the camera. Perspective doesn't
// change with uniform scale, so the curvature, horizon dip and limb look right, while the
// whole globe stays inside the camera's depth range and behind the vehicles.
import * as THREE from 'three';
import earthUrl from './assets/earth-day.jpg';
import cloudUrl from './assets/earth-clouds.jpg';
import { SUN_DIR } from './environment.js';

export const EARTH_R = 6371000;
const K = 0.01;
const D2R = Math.PI / 180;
const SITE = { lat: 25.997 * D2R, lon: -97.155 * D2R }; // Starbase, Texas

const v3 = (v) => `vec3(${v.x.toFixed(5)}, ${v.y.toFixed(5)}, ${v.z.toFixed(5)})`;

// Object space: +Y = north pole, +X = (lat 0, lon 0), +Z = lon -90 deg.
function dirFromLatLon(lat, lon) {
  return new THREE.Vector3(Math.cos(lat) * Math.cos(lon), Math.sin(lat), -Math.cos(lat) * Math.sin(lon));
}

/** Rotation that puts Starbase straight up (+Y), local east on +X and north on -Z. */
function siteOrientation() {
  const up = dirFromLatLon(SITE.lat, SITE.lon);
  const east = new THREE.Vector3(-Math.sin(SITE.lon), 0, -Math.cos(SITE.lon)).normalize();
  const north = new THREE.Vector3().crossVectors(up, east).normalize().negate();
  // check: north should point toward +Y-ish; flip if the cross product went the other way
  if (north.y < 0) north.negate();
  const O = new THREE.Matrix4().makeBasis(east, up, north);
  const W = new THREE.Matrix4().makeBasis(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, -1));
  const R = W.multiply(O.transpose());
  return new THREE.Quaternion().setFromRotationMatrix(R);
}

export function buildSpace(scene) {
  const group = new THREE.Group();
  group.visible = false;
  const loader = new THREE.TextureLoader();
  const day = loader.load(earthUrl);
  day.colorSpace = THREE.SRGBColorSpace;
  day.anisotropy = 8;
  const clouds = loader.load(cloudUrl);
  clouds.anisotropy = 8;
  clouds.wrapS = THREE.RepeatWrapping;

  const earthMat = new THREE.ShaderMaterial({
    uniforms: { uDay: { value: day }, uClouds: { value: clouds }, uCloudShift: { value: 0 } },
    vertexShader: /* glsl */`
      varying vec3 vObjN; varying vec3 vWN; varying vec3 vWP;
      void main() {
        vObjN = normal;
        vWN = normalize(mat3(modelMatrix) * normal);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWP = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D uDay, uClouds;
      uniform float uCloudShift;
      varying vec3 vObjN; varying vec3 vWN; varying vec3 vWP;
      void main() {
        vec3 d = normalize(vObjN);
        float lat = asin(clamp(d.y, -1.0, 1.0));
        float lon = atan(-d.z, d.x);
        vec2 uv = vec2(lon / 6.2831853 + 0.5, lat / 3.14159265 + 0.5);
        vec3 albedo = texture2D(uDay, uv).rgb;
        float cl = texture2D(uClouds, uv + vec2(uCloudShift, 0.0)).r;
        cl = smoothstep(0.08, 0.85, cl);
        vec3 N = normalize(vWN);
        vec3 L = ${v3(SUN_DIR)};
        vec3 V = normalize(cameraPosition - vWP);
        float ndl = max(dot(N, L), 0.0);
        float ocean = smoothstep(0.015, 0.05, albedo.b - max(albedo.r, albedo.g));
        vec3 col = albedo * (ndl * 2.4 + 0.03);
        vec3 R = reflect(-L, N);
        col += vec3(1.0, 0.92, 0.8) * ocean * (pow(max(dot(R, V), 0.0), 80.0) * 1.6 + pow(max(dot(R, V), 0.0), 8.0) * 0.08) * ndl;
        // cloud shadows darken the ground slightly, then the clouds themselves
        col *= 1.0 - 0.35 * cl;
        col = mix(col, vec3(1.0) * (ndl * 2.1 + 0.02), cl * 0.9);
        // atmosphere: bluer and hazier toward the limb
        float mu = max(dot(N, V), 0.0);
        float rim = pow(1.0 - mu, 2.2);
        col = mix(col, vec3(0.32, 0.55, 1.0) * (0.15 + ndl * 1.4), rim * 0.7);
        col += vec3(0.03, 0.06, 0.13) * ndl;
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const earth = new THREE.Mesh(new THREE.SphereGeometry(1, 256, 128), earthMat);
  earth.frustumCulled = false;
  group.add(earth);

  const atmoMat = new THREE.ShaderMaterial({
    vertexShader: /* glsl */`
      varying vec3 vWN; varying vec3 vWP;
      void main() {
        vWN = normalize(mat3(modelMatrix) * normal);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWP = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */`
      varying vec3 vWN; varying vec3 vWP;
      void main() {
        vec3 N = normalize(vWN);
        vec3 V = normalize(cameraPosition - vWP);
        float edge = 1.0 - abs(dot(N, V));
        float lit = smoothstep(-0.25, 0.45, dot(N, ${v3(SUN_DIR)}));
        float a = pow(edge, 5.0) * (0.25 + 1.6 * lit);
        vec3 col = mix(vec3(0.25, 0.48, 1.0), vec3(0.6, 0.78, 1.0), pow(edge, 10.0));
        gl_FragColor = vec4(col * a, a);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.FrontSide, toneMapped: false,
  });
  const atmo = new THREE.Mesh(new THREE.SphereGeometry(1, 128, 64), atmoMat);
  atmo.frustumCulled = false;
  group.add(atmo);

  // Stars: fixed directions, drawn as tiny points far around the camera.
  const n = 2600;
  const pos = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  let s = 12345;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < n; i++) {
    const u = rnd() * 2 - 1, a = rnd() * Math.PI * 2, r = Math.sqrt(1 - u * u);
    pos.set([r * Math.cos(a), u, r * Math.sin(a)], i * 3);
    const b = 0.25 + Math.pow(rnd(), 6) * 2.5, warm = rnd() * 0.25;
    col.set([b, b * (1 - warm * 0.3), b * (1 - warm)], i * 3);
  }
  const sg = new THREE.BufferGeometry();
  sg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  sg.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const stars = new THREE.Points(sg, new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: false, vertexColors: true, depthWrite: false, toneMapped: false, fog: false }));
  stars.frustumCulled = false;
  stars.renderOrder = -9;
  group.add(stars);

  const q = siteOrientation();
  earth.quaternion.copy(q);
  atmo.quaternion.copy(q);
  scene.add(group);
  return { group, earth, atmo, stars, earthMat };
}

/**
 * Place the globe for a camera at world position cam that pretends to be `altitude`
 * metres up, `east`/`south` metres from Starbase along the local ground.
 */
export function updateSpace(sp, cam, altitude, east = 0, south = 0, time = 0) {
  sp.earth.position.set(cam.x - east * K, cam.y - (EARTH_R + altitude) * K, cam.z - south * K);
  sp.earth.scale.setScalar(EARTH_R * K);
  sp.atmo.position.copy(sp.earth.position);
  sp.atmo.scale.setScalar(EARTH_R * K * 1.016);
  sp.stars.position.copy(cam);
  sp.stars.scale.setScalar(200000);
  sp.earthMat.uniforms.uCloudShift.value = time * 0.0004;
}
