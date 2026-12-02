// Engine plumes, reentry plasma, transonic vapour, smoke/dust/fire particles.
import * as THREE from 'three';
import { softSprite, smokeSprite } from './textures.js';

const NOISE = /* glsl */`
  float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x), mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
  }
`;

const shellVert = /* glsl */`
  varying vec2 vUv;
  varying float vRim;
  varying vec3 vWN;
  void main() {
    vUv = uv;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vec3 n = normalize(normalMatrix * normal);
    vRim = abs(dot(n, normalize(-mv.xyz)));
    vWN = normalize((vec4(n, 0.0) * viewMatrix).xyz);
    gl_Position = projectionMatrix * mv;
  }
`;

// ---------------------------------------------------------------- plume

const plumeFrag = /* glsl */`
  uniform float uTime, uIntensity, uDiamonds, uPower, uSeed;
  uniform vec3 uCore, uEdge;
  varying vec2 vUv;
  varying float vRim;
  ${NOISE}
  void main() {
    float along = 1.0 - vUv.y;                 // 0 at the nozzles, 1 at the tail
    float fade = pow(1.0 - along, uPower) * smoothstep(0.0, 0.04, along + 0.01);
    float body = pow(vRim, 1.25);
    float turb = 0.62 + 0.38 * vnoise(vec2(vUv.x * 14.0 + uSeed, along * 16.0 - uTime * 11.0))
                      + 0.18 * vnoise(vec2(vUv.x * 40.0, along * 50.0 - uTime * 23.0));
    float diamonds = 1.0 - uDiamonds * 0.55 * (0.5 + 0.5 * cos(along * 44.0 - 1.4)) * (1.0 - smoothstep(0.0, 0.55, along));
    vec3 col = mix(uEdge, uCore, clamp(fade * body * 1.5, 0.0, 1.0));
    float a = fade * body * turb * diamonds * uIntensity;
    gl_FragColor = vec4(col * a, a);
  }
`;

function plumeMaterial(core, edge, power) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 }, uIntensity: { value: 0 }, uDiamonds: { value: 1 }, uPower: { value: power }, uSeed: { value: Math.random() * 10 },
      uCore: { value: new THREE.Color(core) }, uEdge: { value: new THREE.Color(edge) },
    },
    vertexShader: shellVert,
    fragmentShader: plumeFrag,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false,
  });
}

const coreFrag = /* glsl */`
  uniform float uTime, uIntensity;
  varying vec2 vUv;
  varying float vRim;
  void main() {
    float along = 1.0 - vUv.y;
    float a = pow(1.0 - along, 1.6) * pow(vRim, 0.8) * uIntensity * (0.9 + 0.1 * sin(uTime * 61.0 + along * 30.0));
    vec3 col = mix(vec3(1.0, 0.62, 0.30), vec3(1.0, 0.95, 0.85), pow(1.0 - along, 2.0));
    gl_FragColor = vec4(col * a, a);
  }
`;

// Engine layouts in the plume's frame (origin at the nozzle-exit plane). Order matters:
// the first N entries are the engines lit when N engines run.
const LAYOUT = {
  booster: (() => {
    const out = [];
    const ring = (n, r, off) => { for (let i = 0; i < n; i++) { const a = off + (i / n) * Math.PI * 2; out.push([Math.cos(a) * r, Math.sin(a) * r, 0.66]); } };
    ring(3, 1.05, 0.5); ring(10, 2.45, 0.2); ring(20, 3.82, 0.1);
    return out;
  })(),
  ship: (() => {
    const out = [];
    for (let i = 0; i < 3; i++) { const a = (i / 3) * Math.PI * 2; out.push([Math.cos(a) * 1.15, Math.sin(a) * 1.15, 0.66]); }
    for (let i = 0; i < 3; i++) { const a = Math.PI / 3 + (i / 3) * Math.PI * 2; out.push([Math.cos(a) * 3.02, Math.sin(a) * 3.02, 1.18]); }
    return out;
  })(),
};

/** Plume group: per-engine cores + merged column + nozzle glow. Origin at the nozzle exits, pointing -Y. */
export function createPlume({ cluster }) {
  const g = new THREE.Group();
  const engines = LAYOUT[cluster];
  const coreGeo = new THREE.CylinderGeometry(1, 0.45, 1, 14, 1, true);
  coreGeo.translate(0, -0.5, 0);
  const coreMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uIntensity: { value: 0 } },
    vertexShader: shellVert, fragmentShader: coreFrag,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false,
  });
  const cores = new THREE.InstancedMesh(coreGeo, coreMat, engines.length);
  cores.frustumCulled = false;
  const outerGeo = new THREE.CylinderGeometry(1, 1.55, 1, 48, 1, true);
  outerGeo.translate(0, -0.5, 0);
  const innerGeo = new THREE.CylinderGeometry(0.85, 0.5, 1, 36, 1, true);
  innerGeo.translate(0, -0.5, 0);
  const outer = new THREE.Mesh(outerGeo, plumeMaterial(0xffd0a0, 0xff5a1e, 1.25));
  const inner = new THREE.Mesh(innerGeo, plumeMaterial(0xfffbf0, 0xffbe70, 2.2));
  outer.frustumCulled = inner.frustumCulled = false;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: softSprite(), color: 0xffb070, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false }));
  sprite.position.y = -2;
  g.add(cores, outer, inner, sprite);
  g.renderOrder = 5;
  for (const o of [cores, outer, inner, sprite]) o.renderOrder = 5;
  g.userData = { cores, outer, inner, sprite, engines, cluster, active: -1, coreLen: -1 };
  g.visible = false;
  return g;
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3();

function clusterRadius(cluster, n) {
  if (cluster === 'booster') return n >= 33 ? 4.4 : n >= 13 ? 3.15 : 1.75;
  return n >= 6 ? 4.3 : 1.85;
}

/**
 * throttle 0..1, lit, density = relative air density (plume balloons in thin air),
 * active = number of engines running (first N of the layout).
 */
export function updatePlume(p, throttle, lit, density, time, active) {
  if (!lit || throttle < 0.02) { p.visible = false; return; }
  p.visible = true;
  const u = p.userData;
  const thin = 1 - Math.min(1, density);
  const coreLen = (3.5 + 8 * throttle) * (1 + thin * 0.8);
  if (active !== u.active || Math.abs(coreLen - u.coreLen) > 0.05) {
    u.active = active; u.coreLen = coreLen;
    u.engines.forEach((e, i) => {
      const on = i < active;
      _p.set(e[0], 0, e[1]);
      _s.set(on ? e[2] * 0.95 : 0, on ? coreLen : 0, on ? e[2] * 0.95 : 0);
      _m.compose(_p, _q, _s);
      u.cores.setMatrixAt(i, _m);
    });
    u.cores.instanceMatrix.needsUpdate = true;
  }
  const rc = clusterRadius(u.cluster, active);
  const L = (14 + 50 * throttle) * (1 + thin * 1.7) * (0.7 + 0.3 * rc / 3.15) * (active >= 33 ? 1.35 : 1);
  const spread = 1 + thin * 2.6;
  u.outer.scale.set(rc * spread, L, rc * spread);
  u.inner.scale.set(rc * 0.9 * (1 + thin * 0.6), L * 0.45, rc * 0.9 * (1 + thin * 0.6));
  for (const m of [u.outer.material, u.inner.material]) {
    m.uniforms.uTime.value = time;
    m.uniforms.uDiamonds.value = Math.min(1, density * 1.3) * (0.4 + 0.6 * throttle);
  }
  u.outer.material.uniforms.uIntensity.value = (0.25 + 0.5 * throttle) * (0.7 + 0.3 * density);
  u.inner.material.uniforms.uIntensity.value = 0.45 + 0.55 * throttle;
  u.cores.material.uniforms.uTime.value = time;
  u.cores.material.uniforms.uIntensity.value = 0.6 + 0.8 * throttle;
  const ss = rc * (3.2 + 2.5 * throttle);
  u.sprite.scale.set(ss, ss, 1);
  u.sprite.material.opacity = 0.35 + 0.5 * throttle;
}

// ---------------------------------------------------------------- reentry glow shell

const glowFrag = /* glsl */`
  uniform float uIntensity, uTime, uBottom;
  uniform vec3 uColor, uFlow;
  varying vec2 vUv;
  varying float vRim;
  varying vec3 vWN;
  ${NOISE}
  void main() {
    float expo = max(dot(normalize(vWN), uFlow), 0.0);
    float rim = pow(1.0 - vRim, 1.6);
    float streak = 0.55 + 0.45 * vnoise(vec2(vUv.x * 26.0, vUv.y * 5.0 + uTime * 9.0));
    float w = mix(pow(expo, 1.1) * (0.25 + rim * 1.4), (0.2 + rim) * pow(1.0 - vUv.y, 1.6), uBottom);
    float a = clamp(w * streak * uIntensity, 0.0, 1.2);
    vec3 col = mix(uColor, vec3(1.0, 0.8, 0.55), clamp(a - 0.4, 0.0, 1.0));
    gl_FragColor = vec4(col * a, a);
  }
`;
export function glowMaterial(color = 0xff7a3a) {
  return new THREE.ShaderMaterial({
    uniforms: { uIntensity: { value: 0 }, uTime: { value: 0 }, uColor: { value: new THREE.Color(color) }, uFlow: { value: new THREE.Vector3(0, -1, 0) }, uBottom: { value: 0 } },
    vertexShader: shellVert,
    fragmentShader: glowFrag,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false,
  });
}

// ---------------------------------------------------------------- transonic vapour collar

export function vaporMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uIntensity: { value: 0 }, uTime: { value: 0 } },
    vertexShader: shellVert,
    fragmentShader: /* glsl */`
      uniform float uIntensity, uTime;
      varying vec2 vUv; varying float vRim;
      ${NOISE}
      void main() {
        float edge = smoothstep(0.0, 0.18, vUv.y) * (1.0 - smoothstep(0.55, 1.0, vUv.y));
        float n = 0.5 + 0.5 * vnoise(vec2(vUv.x * 30.0, vUv.y * 8.0 - uTime * 2.0));
        float a = uIntensity * edge * n * (0.25 + 0.75 * pow(1.0 - vRim, 1.2)) * 0.6;
        gl_FragColor = vec4(vec3(0.93, 0.95, 0.98), a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
  });
}

// ---------------------------------------------------------------- particles

/** Pooled camera-facing quads for smoke, dust, steam and fire (no point-size limits). */
export class ParticleField {
  constructor(max, { additive = false, ground = 0.5 } = {}) {
    this.max = max;
    this.ground = ground;
    const quad = new THREE.PlaneGeometry(1, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = quad.index;
    geo.setAttribute('position', quad.getAttribute('position'));
    geo.setAttribute('uv', quad.getAttribute('uv'));
    this.pos = new Float32Array(max * 3);
    this.sz = new Float32Array(max * 2); // size, rotation
    this.col = new Float32Array(max * 4); // rgb, alpha
    const mk = (arr, n) => { const a = new THREE.InstancedBufferAttribute(arr, n); a.setUsage(THREE.DynamicDrawUsage); return a; };
    geo.setAttribute('iPos', mk(this.pos, 3));
    geo.setAttribute('iSz', mk(this.sz, 2));
    geo.setAttribute('iCol', mk(this.col, 4));
    geo.instanceCount = max;
    this.geo = geo;
    this.p = [];
    for (let i = 0; i < max; i++) this.p.push({ life: 0, max: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, s0: 1, s1: 1, a: 1, r: 1, g: 1, b: 1, drag: 0.5, rot: 0, spin: 0 });
    this.next = 0;
    this.live = 0;
    const mat = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: additive ? softSprite() : smokeSprite() } },
      vertexShader: /* glsl */`
        attribute vec3 iPos; attribute vec2 iSz; attribute vec4 iCol;
        varying vec2 vUv; varying vec4 vC;
        void main() {
          vUv = uv; vC = iCol;
          vec4 mv = viewMatrix * vec4(iPos, 1.0);
          float c = cos(iSz.y), s = sin(iSz.y);
          mv.xy += mat2(c, -s, s, c) * position.xy * iSz.x;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */`
        uniform sampler2D uMap; varying vec2 vUv; varying vec4 vC;
        void main() {
          vec4 t = texture2D(uMap, vUv);
          float a = t.a * vC.a;
          if (a < 0.003) discard;
          gl_FragColor = vec4(vC.rgb * ${additive ? 'a' : '1.0'}, a);
          ${additive ? '' : '#include <tonemapping_fragment>\n#include <colorspace_fragment>'}
        }`,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      toneMapped: !additive,
    });
    this.points = new THREE.Mesh(geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 6 : 5;
    this.material = mat;
  }

  emit(o) {
    const p = this.p[this.next];
    this.next = (this.next + 1) % this.max;
    Object.assign(p, { drag: 0.5, a: 1, r: 1, g: 1, b: 1, lift: 0, cool: 0, rot: Math.random() * 6.28, spin: (Math.random() - 0.5) * 0.6, ground: this.ground }, o);
    p.life = p.max;
  }

  update(dt) {
    let n = 0;
    for (let i = 0; i < this.max; i++) {
      const p = this.p[i];
      if (p.life <= 0) { if (this.col[i * 4 + 3] !== 0 || this.sz[i * 2] !== 0) { this.col[i * 4 + 3] = 0; this.sz[i * 2] = 0; } continue; }
      p.life -= dt;
      const k = 1 - Math.max(0, p.life) / p.max; // 0 -> 1
      const dr = Math.exp(-p.drag * dt);
      p.vx *= dr; p.vy *= dr; p.vz *= dr;
      p.vy += p.lift * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.y < p.ground) { p.y = p.ground; p.vy = Math.abs(p.vy) * 0.2; }
      p.rot += p.spin * dt;
      this.pos[i * 3] = p.x; this.pos[i * 3 + 1] = p.y; this.pos[i * 3 + 2] = p.z;
      this.sz[i * 2] = p.s0 + (p.s1 - p.s0) * Math.sqrt(k);
      this.sz[i * 2 + 1] = p.rot;
      const heat = p.cool ? Math.max(0, 1 - k * p.cool) : 1;
      this.col[i * 4] = p.r * heat + (1 - heat) * 0.22;
      this.col[i * 4 + 1] = p.g * heat + (1 - heat) * 0.21;
      this.col[i * 4 + 2] = p.b * heat + (1 - heat) * 0.2;
      this.col[i * 4 + 3] = p.a * Math.min(1, k * 8) * Math.pow(1 - k, 1.2);
      n++;
    }
    this.live = n;
    const g = this.geo.attributes;
    g.iPos.needsUpdate = g.iSz.needsUpdate = g.iCol.needsUpdate = true;
    return n;
  }

  clear() { for (const p of this.p) p.life = 0; }
}
