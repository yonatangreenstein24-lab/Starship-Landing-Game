// Engine plumes, reentry glow, smoke/dust particles and explosions.
import * as THREE from 'three';
import { softSprite } from './textures.js';

const plumeVert = /* glsl */`
  varying vec2 vUv;
  varying float vRim;
  #include <common>
  #include <logdepthbuf_pars_vertex>
  void main() {
    vUv = uv;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vec3 n = normalize(normalMatrix * normal);
    vRim = clamp(abs(dot(n, normalize(-mv.xyz))), 0.0, 1.0);
    gl_Position = projectionMatrix * mv;
    #include <logdepthbuf_vertex>
  }
`;
const plumeFrag = /* glsl */`
  uniform float uTime;
  uniform float uIntensity;
  uniform float uDiamonds;
  uniform vec3 uCore;
  uniform vec3 uEdge;
  uniform float uPower;
  varying vec2 vUv;
  varying float vRim;
  #include <logdepthbuf_pars_fragment>
  void main() {
    #include <logdepthbuf_fragment>
    float along = 1.0 - vUv.y;          // 0 at the nozzle, 1 at the tail
    float fade = pow(clamp(1.0 - along, 0.0, 1.0), uPower);
    float body = pow(max(vRim, 0.0), 1.4);
    float diamonds = 1.0 - uDiamonds * 0.45 * (0.5 + 0.5 * cos(along * 42.0 - 1.2)) * (1.0 - along);
    float flicker = 0.88 + 0.12 * sin(uTime * 53.0 + along * 17.0) * sin(uTime * 31.0);
    vec3 col = mix(uEdge, uCore, clamp(fade * body * 1.3, 0.0, 1.0));
    float a = fade * body * diamonds * flicker * uIntensity;
    gl_FragColor = vec4(col * a, a);
  }
`;

export function plumeMaterial(core, edge, power = 1.6) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 0 },
      uDiamonds: { value: 1 },
      uCore: { value: new THREE.Color(core) },
      uEdge: { value: new THREE.Color(edge) },
      uPower: { value: power },
    },
    vertexShader: plumeVert,
    fragmentShader: plumeFrag,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

/** A plume group: outer glow + inner core, origin at the nozzle exit, pointing down (-Y). */
export function createPlume(radius) {
  const g = new THREE.Group();
  const outerGeo = new THREE.CylinderGeometry(radius * 1.05, radius * 1.6, 1, 40, 1, true);
  outerGeo.translate(0, -0.5, 0);
  const innerGeo = new THREE.CylinderGeometry(radius * 0.8, radius * 0.55, 1, 32, 1, true);
  innerGeo.translate(0, -0.5, 0);
  const outer = new THREE.Mesh(outerGeo, plumeMaterial(0xffd9a8, 0xff6a2a, 1.3));
  const inner = new THREE.Mesh(innerGeo, plumeMaterial(0xffffff, 0xffc47a, 2.4));
  outer.frustumCulled = inner.frustumCulled = false;
  g.add(outer, inner);
  g.userData = { outer, inner, radius };
  g.visible = false;
  return g;
}

/** throttle 0..1, density = relative air density (plume balloons in thin air). */
export function updatePlume(p, throttle, lit, density, time, length = 1) {
  if (!lit || throttle < 0.02) { p.visible = false; return; }
  p.visible = true;
  const { outer, inner } = p.userData;
  const thin = 1 - Math.min(1, density);
  const L = length * (14 + 46 * throttle) * (1 + thin * 1.8);
  const spread = 1 + thin * 2.4;
  outer.scale.set(spread, L, spread);
  inner.scale.set(1 + thin * 0.6, L * 0.42, 1 + thin * 0.6);
  for (const m of [outer.material, inner.material]) {
    m.uniforms.uTime.value = time;
    m.uniforms.uDiamonds.value = Math.min(1, density * 1.2);
  }
  outer.material.uniforms.uIntensity.value = (0.55 + 0.45 * throttle) * (0.75 + 0.25 * density);
  inner.material.uniforms.uIntensity.value = 0.9 + 0.3 * throttle;
}

// ---------------------------------------------------------------- glow shell (reentry)

const glowFrag = /* glsl */`
  uniform float uIntensity;
  uniform float uTime;
  uniform vec3 uColor;
  varying vec2 vUv;
  varying float vRim;
  #include <logdepthbuf_pars_fragment>
  void main() {
    #include <logdepthbuf_fragment>
    float rim = pow(max(0.0, 1.0 - vRim), 2.0);
    float n = 0.8 + 0.2 * sin(vUv.y * 40.0 + uTime * 12.0) * sin(vUv.x * 30.0 - uTime * 7.0);
    float a = clamp(rim * 1.4 + 0.15, 0.0, 1.0) * uIntensity * n;
    gl_FragColor = vec4(uColor * a, a);
  }
`;
export function glowMaterial(color = 0xff7a3a) {
  return new THREE.ShaderMaterial({
    uniforms: { uIntensity: { value: 0 }, uTime: { value: 0 }, uColor: { value: new THREE.Color(color) } },
    vertexShader: plumeVert,
    fragmentShader: glowFrag,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
  });
}

// ---------------------------------------------------------------- particles

/** Pooled billboard particles for smoke, dust and fire. */
export class ParticleField {
  constructor(max, { additive = false, color = 0xffffff } = {}) {
    this.max = max;
    this.geo = new THREE.BufferGeometry();
    this.pos = new Float32Array(max * 3);
    this.size = new Float32Array(max);
    this.alpha = new Float32Array(max);
    this.col = new Float32Array(max * 3);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    this.geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1));
    this.geo.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3));
    this.p = [];
    for (let i = 0; i < max; i++) this.p.push({ life: 0, max: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, s0: 1, s1: 1, a: 1, r: 1, g: 1, b: 1, drag: 0.5 });
    this.next = 0;
    const mat = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: softSprite() }, uScale: { value: 600 } },
      vertexShader: /* glsl */`
        attribute float aSize; attribute float aAlpha; attribute vec3 aColor;
        varying float vA; varying vec3 vC;
        uniform float uScale;
        #include <common>
        #include <logdepthbuf_pars_vertex>
        void main() {
          vA = aAlpha; vC = aColor;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp(aSize * uScale / max(1.0, -mv.z), 0.0, 900.0);
          gl_Position = projectionMatrix * mv;
          #include <logdepthbuf_vertex>
        }`,
      fragmentShader: /* glsl */`
        uniform sampler2D uMap; varying float vA; varying vec3 vC;
        #include <logdepthbuf_pars_fragment>
        void main() {
          #include <logdepthbuf_fragment>
          vec4 t = texture2D(uMap, gl_PointCoord);
          float a = t.a * vA;
          if (a < 0.003) discard;
          gl_FragColor = vec4(vC * ${additive ? 'a' : '1.0'}, a);
        }`,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(this.geo, mat);
    this.points.frustumCulled = false;
    this.material = mat;
  }

  emit(o) {
    const p = this.p[this.next];
    this.next = (this.next + 1) % this.max;
    Object.assign(p, { drag: 0.5, a: 1, r: 1, g: 1, b: 1 }, o);
    p.life = p.max;
  }

  update(dt) {
    let n = 0;
    for (let i = 0; i < this.max; i++) {
      const p = this.p[i];
      if (p.life <= 0) { this.alpha[i] = 0; this.size[i] = 0; continue; }
      p.life -= dt;
      const k = 1 - Math.max(0, p.life) / p.max; // 0 -> 1
      const dr = Math.exp(-p.drag * dt);
      p.vx *= dr; p.vy *= dr; p.vz *= dr;
      p.vy += (p.lift || 0) * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.y < 0.5) { p.y = 0.5; p.vy = Math.abs(p.vy) * 0.2; }
      this.pos[i * 3] = p.x; this.pos[i * 3 + 1] = p.y; this.pos[i * 3 + 2] = p.z;
      this.size[i] = p.s0 + (p.s1 - p.s0) * Math.sqrt(k);
      this.alpha[i] = p.a * Math.sin(Math.PI * Math.min(1, k * 1.15 + 0.08)) * (1 - k * 0.3);
      const heat = p.cool ? Math.max(0, 1 - k * p.cool) : 1;
      this.col[i * 3] = p.r * heat + (1 - heat) * 0.25;
      this.col[i * 3 + 1] = p.g * heat + (1 - heat) * 0.23;
      this.col[i * 3 + 2] = p.b * heat + (1 - heat) * 0.22;
      n++;
    }
    for (const k of ['position', 'aSize', 'aAlpha', 'aColor']) this.geo.attributes[k].needsUpdate = true;
    return n;
  }

  clear() { for (const p of this.p) p.life = 0; }
}
