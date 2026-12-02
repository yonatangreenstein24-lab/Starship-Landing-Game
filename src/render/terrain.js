// Land-cover maps for the ground shader, painted once at startup with Canvas 2D.
//
// Two maps, each a colour texture plus a mask texture:
//  - FAR: ~72 km square around Starbase at ~35 m per pixel. Farm fields, the Rio
//    Grande and its resacas, Bahia Grande and South Bay, Laguna Madre, the Brownsville
//    Ship Channel, highways and the towns: Brownsville, Matamoros, Port Isabel,
//    Laguna Vista, Los Fresnos and South Padre Island.
//  - NEAR: ~5.4 km square around the pad at ~2.6 m per pixel. It starts as an
//    upscaled copy of the far map, then gets the launch site's gravel aprons, pads,
//    tank-farm slabs, access roads, parking lots full of cars, ponds, the production
//    site's yard and Starbase village.
// Mask channels: R = built-up (0.3..0.7 houses, 0.8..1 commercial/downtown,
// ~0.15 parks), G = 1 farm field / 0.5 paved (no bushes or stripes), B = water.
// The shader adds the small stuff (house lots, field rows, bushes) procedurally.
//
// Geography is laid out like the real coast: north = -Z, the Gulf = +X.
import * as THREE from 'three';
import { rng } from './textures.js';
import { shoreX, PASS_Z, LAGUNA_W0, LAGUNA_W1, BROWNSVILLE, PORT_ISABEL } from './environment.js';

export const FAR = { x0: -60000, z0: -36000, w: 72000 };
export const NEAR = { x0: -4400, z0: -2700, w: 5400 };
export const MATAMOROS = { x: -37500, z: 14500, r: 7200 };
export const RIVER_MOUTH_Z = 4300;

const MASK = {
  natural: 'rgb(0,0,0)',
  field: 'rgb(0,255,0)',
  paved: 'rgb(0,128,0)',
  water: 'rgb(0,0,255)',
  park: 'rgb(38,0,0)',
  houses: (d) => `rgb(${Math.round(255 * (0.3 + 0.4 * d))},0,0)`,
  commercial: 'rgb(220,0,0)',
  downtown: 'rgb(255,0,0)',
};

class Painter {
  constructor(n, b) {
    this.n = n; this.b = b;
    this.c = document.createElement('canvas'); this.c.width = this.c.height = n;
    this.m = document.createElement('canvas'); this.m.width = this.m.height = n;
    this.g = this.c.getContext('2d', { willReadFrequently: false });
    this.mg = this.m.getContext('2d', { willReadFrequently: true });
    const k = n / b.w;
    for (const g of [this.g, this.mg]) g.setTransform(k, 0, 0, k, -b.x0 * k, -b.z0 * k);
    this.k = k;
  }
  // Fill a path (built by fn(ctx)) in colour, and in the mask when mask is given.
  fill(fn, color, mask, alpha = 1) {
    if (color) { const g = this.g; g.globalAlpha = alpha; g.beginPath(); fn(g); g.fillStyle = color; g.fill(); g.globalAlpha = 1; }
    if (mask) { const g = this.mg; g.beginPath(); fn(g); g.fillStyle = mask; g.fill(); }
  }
  line(pts, width, color, mask, alpha = 1) {
    const draw = (g) => { g.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]); };
    for (const [g, style] of [[this.g, color], [this.mg, mask]]) {
      if (!style) continue;
      g.globalAlpha = g === this.g ? alpha : 1;
      g.beginPath(); draw(g);
      g.lineWidth = Math.max(width, 0.6 / this.k);
      g.lineCap = 'round'; g.lineJoin = 'round';
      g.strokeStyle = style; g.stroke();
      g.globalAlpha = 1;
    }
  }
  // Soft round blotch (colour only).
  blot(x, z, r, rgb, a) {
    const g = this.g;
    const grd = g.createRadialGradient(x, z, 0, x, z, r);
    grd.addColorStop(0, `rgba(${rgb},${a})`);
    grd.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = grd;
    g.fillRect(x - r, z - r, r * 2, r * 2);
  }
}

// Irregular closed blob around (cx, cz).
function blob(cx, cz, rx, rz, seed, rough = 0.22, rot = 0) {
  const r = rng(seed);
  const ph = [r() * 6.28, r() * 6.28, r() * 6.28, r() * 6.28];
  const pts = [];
  const N = 72;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2;
    const k = 1 + rough * (0.55 * Math.sin(a * 2 + ph[0]) + 0.3 * Math.sin(a * 3 + ph[1]) + 0.2 * Math.sin(a * 5 + ph[2]) + 0.1 * Math.sin(a * 9 + ph[3]));
    const x = Math.cos(a) * rx * k, z = Math.sin(a) * rz * k;
    pts.push([cx + x * Math.cos(rot) - z * Math.sin(rot), cz + x * Math.sin(rot) + z * Math.cos(rot)]);
  }
  return (g) => { g.moveTo(pts[0][0], pts[0][1]); for (const p of pts) g.lineTo(p[0], p[1]); g.closePath(); };
}
const rect = (x0, z0, x1, z1) => (g) => g.rect(Math.min(x0, x1), Math.min(z0, z1), Math.abs(x1 - x0), Math.abs(z1 - z0));
const ellipse = (x, z, rx, rz, rot = 0) => (g) => g.ellipse(x, z, rx, rz, rot, 0, Math.PI * 2);

// Polyline through control points, resampled every `step` m, with a sideways wobble.
function wobbleLine(ctrl, step, wob) {
  const out = [];
  let s = 0;
  for (let i = 0; i < ctrl.length - 1; i++) {
    const [ax, az] = ctrl[i], [bx, bz] = ctrl[i + 1];
    const len = Math.hypot(bx - ax, bz - az);
    const dx = (bx - ax) / len, dz = (bz - az) / len;
    for (let t = 0; t < len; t += step, s += step) {
      const o = wob ? wob(s) : 0;
      out.push([ax + dx * t - dz * o, az + dz * t + dx * o]);
    }
  }
  out.push(ctrl[ctrl.length - 1]);
  return out;
}

export function riverPoints() {
  const ramp = (s) => Math.min(1, s / 2500);
  return wobbleLine(
    [[shoreX(RIVER_MOUTH_Z) + 60, RIVER_MOUTH_Z], [-5000, 5200], [-13000, 4500], [-21000, 6300], [-29000, 7000], [-36000, 7700], [-45000, 9300], [-64000, 10200]],
    40,
    (s) => ramp(s) * (520 * Math.sin((s / 2300) * 6.283 + 1.5 * Math.sin((s / 7100) * 6.283)) + 260 * Math.sin((s / 5200) * 6.283 + 2)),
  );
}

// Highway 4 (Boca Chica Blvd) from the launch site to Brownsville.
export function highway4() {
  return wobbleLine([[-40, 120], [-1200, 128], [-3600, 150], [-8000, 420], [-14000, -250], [-22000, -150], [-30000, 450], [-34500, 1000]], 60,
    (s) => (s < 4000 ? 0 : 60 * Math.sin(s / 1700)));
}

const farmEdge = (z) => -13500 - 2200 * Math.sin(z / 9000) - 900 * Math.sin(z / 2300 + 1);

const CROPS = ['#66774a', '#717f50', '#7b8656', '#5f6f44', '#87795c', '#7d7055', '#958a6c', '#a19779', '#74684f', '#8a8f62', '#a89d80', '#6b7a4e', '#8c8068', '#7f8a5c'];

function paintFar(n) {
  const P = new Painter(n, FAR);
  const r = rng(9091);
  const { x0, z0, w } = FAR;
  const pick = (a) => a[Math.floor(r() * a.length)];

  // 1. Coastal prairie and tidal flats with large-scale variety.
  P.fill(rect(x0, z0, x0 + w, z0 + w), '#958b6d', MASK.natural);
  const tones = ['112,110,82', '98,102,72', '170,160,128', '150,146,128', '82,90,60', '126,118,88', '140,128,96'];
  for (let i = 0; i < 5200; i++) {
    const x = x0 + r() * w, z = z0 + r() * w;
    P.blot(x, z, 120 + r() * r() * 1600, pick(tones), 0.18 + r() * 0.3);
  }
  // grey algal flats and salt-tinged pans between the beach and the river
  for (let i = 0; i < 260; i++) {
    const x = -9000 + r() * 9300, z = -1500 + r() * 7000;
    if (x > shoreX(z) - 250) continue;
    P.blot(x, z, 150 + r() * 650, r() < 0.5 ? '160,156,142' : '128,124,108', 0.25 + r() * 0.25);
  }

  // 2. Farmland: quarter-mile cells split into fields, mile roads between them.
  const Q = 402.3, MILE = 1609.3;
  for (let gx = Math.floor(x0 / Q) * Q; gx < -9000; gx += Q) {
    for (let gz = Math.floor(z0 / Q) * Q; gz < z0 + w; gz += Q) {
      if (gx + Q > farmEdge(gz)) continue;
      const split = r();
      const parts = split < 0.45 ? [[0, 0, 1, 1]] : split < 0.75 ? [[0, 0, 0.5, 1], [0.5, 0, 1, 1]] : split < 0.9 ? [[0, 0, 1, 0.5], [0, 0.5, 1, 1]] : [[0, 0, 0.5, 0.5], [0.5, 0, 1, 0.5], [0, 0.5, 0.5, 1], [0.5, 0.5, 1, 1]];
      for (const [a, b, c, d] of parts) {
        if (r() < 0.07) continue; // fallow / brush
        const fx0 = gx + a * Q + 5, fz0 = gz + b * Q + 5, fx1 = gx + c * Q - 5, fz1 = gz + d * Q - 5;
        P.fill(rect(fx0, fz0, fx1, fz1), pick(CROPS), MASK.field);
        if (r() < 0.35) P.fill(rect(fx0, fz0, fx1, fz1), pick(CROPS), null, 0.45); // patchy crop
        if (r() < 0.3) P.blot(fx0 + (fx1 - fx0) * r(), fz0 + (fz1 - fz0) * r(), 120 + r() * 160, r() < 0.5 ? '70,80,50' : '160,150,120', 0.25); // wet/dry spots
      }
      if (r() < 0.06) P.fill(ellipse(gx + Q * (0.2 + r() * 0.6), gz + Q * (0.2 + r() * 0.6), 30 + r() * 50, 20 + r() * 40), '#3c4f4a', MASK.water);
      if (r() < 0.12) P.line([[gx, gz], [gx, gz + Q]], 14, '#3f4f2c', MASK.natural, 0.8); // windbreak
    }
  }
  for (let gx = Math.floor(x0 / MILE) * MILE; gx < -11000; gx += MILE) {
    for (let gz = Math.floor(z0 / MILE) * MILE; gz < z0 + w; gz += MILE) {
      const edge = farmEdge(gz);
      if (gx < edge) P.line([[gx, gz], [gx, gz + MILE]], 9, '#77736a', MASK.paved);
      if (gx + MILE < edge) P.line([[gx, gz], [gx + MILE, gz]], 9, '#77736a', MASK.paved);
    }
  }

  // 3. Towns (water and roads are painted over them afterwards).
  const town = (cx, cz, rx, rz, seed, density = 0.6, rough = 0.25, rot = 0) => {
    const path = blob(cx, cz, rx, rz, seed, rough, rot);
    P.fill(path, '#76776a', MASK.houses(density));
    // neighbourhood variety: leafy older blocks, bare new subdivisions, grey strips
    P.g.save(); P.g.beginPath(); path(P.g); P.g.clip();
    const n = Math.round((rx * rz) / 60000);
    for (let i = 0; i < n; i++) {
      const x = cx + (r() * 2 - 1) * rx * 1.2, z = cz + (r() * 2 - 1) * rz * 1.2;
      const k = r();
      P.blot(x, z, 80 + r() * 350, k < 0.45 ? '62,74,48' : k < 0.75 ? '150,144,128' : '112,110,104', 0.3 + r() * 0.3);
    }
    for (let x = Math.floor((cx - rx * 1.3) / 512) * 512; x < cx + rx * 1.3; x += 512) P.line([[x, cz - rz * 1.3], [x, cz + rz * 1.3]], 12, 'rgba(70,70,66,0.5)', null);
    for (let z = Math.floor((cz - rz * 1.3) / 384) * 384; z < cz + rz * 1.3; z += 384) P.line([[cx - rx * 1.3, z], [cx + rx * 1.3, z]], 12, 'rgba(70,70,66,0.5)', null);
    P.g.restore();
  };
  const B = BROWNSVILLE, M = MATAMOROS;
  town(B.x, B.z, B.r, B.r * 0.85, 11, 0.65);
  town(B.x - 4500, B.z - 6500, 3200, 2600, 12, 0.5);
  town(B.x + 7000, B.z - 2500, 3000, 1800, 13, 0.45);
  town(M.x, M.z, M.r, M.r * 0.8, 14, 0.7);
  town(M.x - 6000, M.z + 3000, 3800, 3000, 15, 0.55);
  town(M.x + 5500, M.z - 1000, 2600, 2400, 16, 0.5);
  const piX = shoreX(PORT_ISABEL.z) - PORT_ISABEL.dx - 900;
  town(piX, PORT_ISABEL.z, 1100, 1400, 17, 0.6);
  town(piX - 500, PORT_ISABEL.z - 3600, 800, 900, 18, 0.45); // Laguna Vista
  town(-30500, -9000, 1500, 1300, 19, 0.45);                   // Los Fresnos
  town(-3650, 150, 420, 260, 20, 0.35);                        // Starbase village
  // South Padre Island: built up from the pass northwards
  P.fill((g) => {
    const pts = [];
    for (let z = PASS_Z - 650; z > -17000; z -= 200) pts.push([shoreX(z) - 230, z]);
    for (let z = -17000; z <= PASS_Z - 650; z += 200) pts.push([shoreX(z) - LAGUNA_W0 + 120, z]);
    g.moveTo(pts[0][0], pts[0][1]); for (const p of pts) g.lineTo(p[0], p[1]); g.closePath();
  }, '#86857a', MASK.houses(0.7));
  // commercial and industrial districts, parks and downtown cores
  for (let i = 0; i < 70; i++) {
    const c = r() < 0.55 ? B : M;
    const a = r() * 6.283, d = Math.sqrt(r()) * c.r * 0.9;
    const x = c.x + Math.cos(a) * d, z = c.z + Math.sin(a) * d * 0.8;
    const sx = 150 + r() * 500, sz = 120 + r() * 380;
    if (r() < 0.3) P.fill(rect(x, z, x + sx * 0.7, z + sz * 0.7), '#5f7444', MASK.park);
    else P.fill(rect(x, z, x + sx, z + sz), '#9b9890', MASK.commercial);
  }
  P.fill(blob(B.x, B.z + 200, 950, 750, 21, 0.2), '#77746e', MASK.downtown);
  P.fill(blob(M.x + 800, M.z - 1500, 1100, 900, 22, 0.2), '#7a766e', MASK.downtown);
  P.fill(blob(-26800, -2300, 1900, 1100, 23, 0.25), '#a09d95', MASK.commercial); // Port of Brownsville
  // airport east of Brownsville
  P.fill(blob(-30800, 2400, 1500, 900, 24, 0.12, 0.3), '#8f8c74', MASK.paved);
  for (const [cx, cz, L, a] of [[-30800, 2400, 2400, 0.3], [-30600, 2600, 1800, 1.75]]) {
    const dx = Math.cos(a) * L / 2, dz = Math.sin(a) * L / 2;
    P.line([[cx - dx, cz - dz], [cx + dx, cz + dz]], 46, '#bdbab2', MASK.paved);
  }

  // 4. Water: lagoons, Laguna Madre, ship channel, the river and its resacas.
  const flatEdge = '#9f9883', shallow = '#4f6a63', bay = '#335a60';
  for (const [cx, cz, rx, rz, s] of [[-11500, -2700, 3300, 1350, 31], [-7000, -2200, 1300, 650, 32], [-900, -3800, 1300, 900, 33], [-4200, -3600, 900, 500, 34], [-16500, -3800, 1600, 800, 35]]) {
    P.fill(blob(cx, cz, rx * 1.07, rz * 1.1, s, 0.3), flatEdge, MASK.natural, 0.6);
    P.fill(blob(cx, cz, rx, rz, s, 0.3), shallow, MASK.water);
  }
  for (let i = 0; i < 90; i++) { // small ponds and tidal pools near the coast
    const x = -14000 + r() * 13500, z = -4500 + r() * 9500;
    if (x > shoreX(z) - 350) continue;
    P.fill(blob(x, z, 40 + r() * 220, 30 + r() * 140, 100 + i, 0.4, r() * 3), r() < 0.5 ? '#4a625c' : '#596b60', MASK.water);
  }
  // Laguna Madre behind South Padre Island, and Brazos Santiago Pass
  P.fill((g) => {
    const pts = [];
    for (let z = PASS_Z + 200; z > z0 - 10; z -= 250) pts.push([shoreX(z) - LAGUNA_W0 - 40 * Math.sin(z / 900), z]);
    for (let z = z0 - 10; z <= PASS_Z + 200; z += 250) pts.push([shoreX(z) - LAGUNA_W1 + 350 * Math.sin(z / 2100) + 200 * Math.sin(z / 700), z]);
    g.moveTo(pts[0][0], pts[0][1]); for (const p of pts) g.lineTo(p[0], p[1]); g.closePath();
  }, bay, MASK.water);
  P.fill(rect(shoreX(PASS_Z) - LAGUNA_W0 - 300, PASS_Z - 380, shoreX(PASS_Z) + 300, PASS_Z + 380), bay, MASK.water);
  for (let z = PASS_Z - 1200; z > z0; z -= 380 + r() * 500) { // dredge-spoil islands along the Intracoastal
    const x = shoreX(z) - 3600 + (r() - 0.5) * 300;
    P.fill(blob(x, z, 60 + r() * 120, 40 + r() * 80, 400 + z, 0.4), '#b3aa8c', MASK.natural);
  }
  // Brownsville Ship Channel with spoil banks, and the port's turning basin
  const chan = [[shoreX(PASS_Z) - LAGUNA_W0 - 100, PASS_Z + 150], [-6200, PASS_Z + 450], [-10000, -5300], [-18000, -4300], [-25600, -3000]];
  P.line(chan, 380, '#b6ad94', MASK.natural);
  P.line(chan, 170, '#2c4f57', MASK.water);
  P.fill(ellipse(-25800, -2950, 900, 230, -0.15), '#2c4f57', MASK.water);
  // Rio Grande: riparian woodland, then the muddy river
  const river = riverPoints();
  P.line(river, 300, '#4f5a39', MASK.natural, 0.85);
  P.line(river, 75, '#5b5d44', MASK.water);
  for (let i = 0; i < 22; i++) { // resacas: old river loops
    const base = river[Math.floor(r() * (river.length * 0.8)) + 60];
    if (!base) continue;
    const cx = base[0] + (r() - 0.5) * 2500, cz = base[1] - 500 - r() * 2500;
    const rad = 350 + r() * 600, a0 = r() * 6.28;
    const draw = (g) => g.arc(cx, cz, rad, a0, a0 + 2.2 + r() * 1.5);
    P.g.lineCap = 'round'; P.mg.lineCap = 'round';
    for (const [g, style, wdt] of [[P.g, 'rgba(62,80,48,0.85)', 130], [P.g, '#40544e', 45], [P.mg, MASK.water, 45]]) {
      g.beginPath(); draw(g); g.lineWidth = wdt; g.strokeStyle = style; g.stroke();
    }
  }

  // 5. Highways and arterials (on top of everything; bridges over water).
  const road = (pts, wdt, col = '#4a4945') => P.line(pts, wdt, col, MASK.paved);
  road(highway4(), 16);
  road(wobbleLine([[-27500, -2600], [-20000, -5600], [-12500, -7000], [piX + 300, PORT_ISABEL.z + 300]], 80, null), 26); // Hwy 48
  road(wobbleLine([[piX, PORT_ISABEL.z], [-14000, -9300], [-22000, -9100], [-30500, -9000], [x0, -9200]], 80, null), 20); // Hwy 100
  road(wobbleLine([[-39500, z0], [-39000, -12000], [-38200, 0], [-37800, 7600], [-38500, 16000], [-40000, z0 + w]], 80, (s) => 80 * Math.sin(s / 3000)), 30); // US 77 / Mex 101
  road([[shoreX(PORT_ISABEL.z - 400) - PORT_ISABEL.dx + 200, PORT_ISABEL.z - 400], [shoreX(PORT_ISABEL.z - 400) - LAGUNA_W0 + 100, PORT_ISABEL.z - 400]], 16, '#8c8a84'); // causeway
  road(wobbleLine([[shoreX(PASS_Z - 700) - 700, PASS_Z - 700], [shoreX(-20000) - 700, -20000], [shoreX(z0) - 650, z0]], 100, null), 16); // Padre Blvd
  road([[-3600, 150], [-3700, -1200], [-4200, -2600]], 9, '#5a5852'); // back road
  // arterial grid inside the cities
  for (const c of [B, M]) {
    P.g.save(); P.mg.save();
    for (const g of [P.g, P.mg]) { g.beginPath(); blob(c.x, c.z, c.r * 1.25, c.r * 1.1, 77 + c.x, 0.25)(g); g.clip(); }
    for (let k = -6; k <= 6; k++) {
      road([[c.x + k * MILE * 0.5, c.z - c.r * 1.5], [c.x + k * MILE * 0.5 + 300, c.z + c.r * 1.5]], 18, '#55534e');
      road([[c.x - c.r * 1.5, c.z + k * MILE * 0.5], [c.x + c.r * 1.5, c.z + k * MILE * 0.5 - 200]], 18, '#55534e');
    }
    P.g.restore(); P.mg.restore();
  }
  return P;
}

function paintNear(n, far) {
  const P = new Painter(n, NEAR);
  const r = rng(5150);
  const pick = (a) => a[Math.floor(r() * a.length)];
  // start from the far map, upscaled
  const s = far.n / FAR.w;
  const sx = (NEAR.x0 - FAR.x0) * s, sy = (NEAR.z0 - FAR.z0) * s, sw = NEAR.w * s;
  for (const [dst, src] of [[P.g, far.c], [P.mg, far.m]]) {
    dst.save(); dst.setTransform(1, 0, 0, 1, 0, 0);
    dst.imageSmoothingEnabled = true;
    dst.drawImage(src, sx, sy, sw, sw, 0, 0, n, n);
    dst.restore();
  }
  const { x0, z0, w } = NEAR;
  // fine natural variety: scrub clumps, bare sand, salt-crusted pans, wet hollows
  const tones = ['86,94,62', '70,78,50', '176,164,130', '182,176,158', '120,114,90', '104,112,76', '140,132,104'];
  for (let i = 0; i < 16000; i++) {
    const x = x0 + r() * w, z = z0 + r() * w;
    if (x > shoreX(z) - 330) continue;
    P.blot(x, z, 6 + r() * r() * 140, pick(tones), 0.25 + r() * 0.4);
  }
  // dune ridge behind the beach
  for (let z = z0; z < z0 + w; z += 9) {
    const x = shoreX(z) - 200 - 50 * Math.sin(z / 140) - 25 * Math.sin(z / 37);
    P.blot(x, z, 25 + r() * 45, r() < 0.6 ? '96,104,66' : '182,170,136', 0.25);
  }
  // drainage channels winding across the flats
  for (let i = 0; i < 9; i++) {
    let x = -3800 + r() * 3400, z = 400 + r() * 2000, a = r() * 6.28;
    const pts = [];
    for (let k = 0; k < 160; k++) { a += (r() - 0.5) * 0.5; x += Math.cos(a) * 12; z += Math.sin(a) * 12; pts.push([x, z]); }
    P.line(pts, 14, 'rgba(70,82,70,0.8)', null);
    P.line(pts, 5, '#4a5e58', MASK.water);
  }
  for (let i = 0; i < 40; i++) {
    const x = -4200 + r() * 4300, z = -2600 + r() * 5200;
    if (x > shoreX(z) - 400 || (Math.abs(z - 140) < 120) || (x > -700 && Math.abs(z) < 700)) continue;
    P.fill(blob(x, z, 15 + r() * 60, 10 + r() * 40, 900 + i, 0.4, r() * 3), '#4d625c', MASK.water);
  }

  const gravel = '#a8a294', conc = '#bdb9b0', asphalt = '#454440';
  // Highway 4 with lighter shoulders
  const hw = highway4().filter((p) => p[0] > x0 - 200);
  P.line(hw, 17, '#8a857a', MASK.paved);
  P.line(hw, 11, asphalt, MASK.paved);
  // Orbital launch site A: gravel apron, tank-farm slabs, roads
  P.fill(blob(-40, 10, 245, 240, 41, 0.08), gravel, MASK.paved);
  P.fill(rect(-165, 55, -60, 140), conc, MASK.paved);
  P.fill(rect(-125, -112, -40, -88), conc, MASK.paved);
  P.fill(rect(-120, 30, -20, 50), conc, MASK.paved);
  // pad B and its tower
  P.fill(blob(-70, -430, 140, 130, 42, 0.08), gravel, MASK.paved);
  P.fill(ellipse(-60, -430, 55, 55), conc, MASK.paved);
  P.line([[-150, 120], [-260, 60], [-270, -430], [-140, -430]], 9, asphalt, MASK.paved);
  P.line([[-150, -380], [-150, 180]], 8, '#6d6a62', MASK.paved); // beach access
  P.line([[-150, 180], [-150, 260], [-40, 120]], 8, asphalt, MASK.paved);
  // site parking and its cars
  // parking lots (the parked cars are 3D, in props.js), with faint bay lines
  const lot = (lx0, lz0, lx1, lz1) => {
    P.fill(rect(lx0, lz0, lx1, lz1), '#52514c', MASK.paved);
    for (let z = lz0 + 3; z < lz1 - 3; z += 12) P.line([[lx0 + 2, z + 4.9], [lx1 - 2, z + 4.9]], 0.4, 'rgba(200,200,190,0.35)', null);
  };
  lot(-520, 160, -360, 250, 0.75);
  lot(-330, -250, -260, -150, 0.5);
  // production site (bays are 3D in site.js) and its yard, lots and roads
  P.fill(rect(-3020, 520, -2150, 1420), '#a6a297', MASK.paved);
  P.fill(rect(-2900, 380, -2350, 500), '#9d9a92', MASK.paved);
  lot(-2140, 560, -1960, 900, 0.85);
  lot(-3200, 600, -3040, 820, 0.8);
  lot(-2700, 220, -2300, 330, 0.7);
  P.line([[-2600, 150], [-2600, 520]], 10, asphalt, MASK.paved);
  P.line([[-2100, 150], [-2100, 1400]], 10, asphalt, MASK.paved);
  P.line([[-3100, 150], [-3100, 1400]], 10, asphalt, MASK.paved);
  P.fill(rect(-2050, 1050, -1900, 1180), '#4a5e58', MASK.water); // retention pond
  // Starbase village: streets and yards
  P.fill(blob(-3650, 150, 430, 270, 20, 0.2), '#7d7d62', MASK.houses(0.35));
  for (const z of [30, 270]) P.line([[-4100, z], [-3250, z]], 7, asphalt, MASK.paved);
  for (let x = -4050; x < -3300; x += 150) P.line([[x, -120], [x, 420]], 6, asphalt, MASK.paved);
  // scorch fan around the pads
  for (let i = 0; i < 40; i++) { const a = r() * 6.28, d = 60 + r() * 140; P.blot(Math.cos(a) * d, Math.sin(a) * d, 30 + r() * 50, '60,56,50', 0.12); }
  return P;
}

function texFrom(canvas, srgb, aniso) {
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.anisotropy = aniso;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.flipY = false;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

/** Paint both maps. Returns textures plus a sampler of the far mask for placing buildings. */
export function buildLandMaps({ mobile = false } = {}) {
  const far = paintFar(mobile ? 1024 : 2048);
  const near = paintNear(mobile ? 1024 : 2048, far);
  const fd = far.mg.getImageData(0, 0, far.n, far.n).data;
  const nd = near.mg.getImageData(0, 0, near.n, near.n).data;
  const sampler = (data, n, b) => (x, z) => {
    const u = Math.floor(((x - b.x0) / b.w) * n), v = Math.floor(((z - b.z0) / b.w) * n);
    if (u < 0 || v < 0 || u >= n || v >= n) return [0, 0, 0];
    const i = (v * n + u) * 4;
    return [data[i] / 255, data[i + 1] / 255, data[i + 2] / 255];
  };
  return {
    farTex: texFrom(far.c, true, 16), farMask: texFrom(far.m, false, 16),
    nearTex: texFrom(near.c, true, 16), nearMask: texFrom(near.m, false, 16),
    sampleFar: sampler(fd, far.n, FAR),
    sampleNear: sampler(nd, near.n, NEAR),
  };
}
