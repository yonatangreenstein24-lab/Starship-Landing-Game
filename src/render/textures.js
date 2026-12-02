// Procedural canvas textures, so the build stays a single self-contained file.
// Canvas row 0 maps to the TOP of a cylinder (three's CylinderGeometry uv.y = 1 at the top).
import * as THREE from 'three';

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')];
}

// Deterministic pseudo-random for texture detail.
export function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function tex(c, { repeat = [1, 1], srgb = true, aniso = 8, wrap = true } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (wrap) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat[0], repeat[1]);
  t.anisotropy = aniso;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * Stainless-steel skin. Returns { map, orm, normal } where orm packs roughness (G) and
 * metalness (B) so one texture feeds both roughnessMap and metalnessMap.
 * rings: weld rings over the texture height; sheets: panels per ring around the hull.
 * opts.soot (0..1) darkens the bottom; opts.frost = [v0, v1] marks a band (fraction of
 * height from the bottom) with residual-propellant frost; opts.heatTint tints the bottom.
 */
export function steelTextures(rings = 36, seed = 7, opts = {}) {
  const W = 1024, H = opts.height || 2048;
  const r = rng(seed);
  const [c, g] = canvas(W, H);
  const [oc, og] = canvas(W, H);
  const [nc, ng] = canvas(W, H);
  g.fillStyle = '#c8cbce'; g.fillRect(0, 0, W, H);
  og.fillStyle = 'rgb(0,80,255)'; og.fillRect(0, 0, W, H);
  ng.fillStyle = 'rgb(128,128,255)'; ng.fillRect(0, 0, W, H);
  const ringH = H / rings;
  const sheets = opts.sheets || 3;
  for (let i = 0; i < rings; i++) {
    const y0 = i * ringH;
    const off = r() * W;
    for (let j = 0; j < sheets; j++) {
      const x0 = off + (j / sheets) * W;
      const l = 192 + Math.floor(r() * 30);
      const warm = Math.floor((r() - 0.5) * 8);
      const rough = 50 + Math.floor(r() * 55);
      for (const dx of [0, -W]) {
        g.fillStyle = `rgb(${l + warm},${l + 1},${l + 3 - warm})`;
        g.fillRect(x0 + dx, y0, W / sheets + 1, ringH + 1);
        og.fillStyle = `rgb(0,${rough},255)`;
        og.fillRect(x0 + dx, y0, W / sheets + 1, ringH + 1);
      }
      // vertical weld between sheets: raised bead in the normal map
      const sx = ((x0 % W) + W) % W;
      ng.fillStyle = 'rgb(160,128,240)'; ng.fillRect(sx - 2, y0, 2, ringH);
      ng.fillStyle = 'rgb(96,128,240)'; ng.fillRect(sx, y0, 2, ringH);
      g.fillStyle = 'rgba(120,112,104,0.35)'; g.fillRect(sx - 1, y0, 2, ringH);
      og.fillStyle = 'rgb(0,150,255)'; og.fillRect(sx - 2, y0, 4, ringH);
    }
    // subtle oil-canning: broad soft dents per ring
    for (let k = 0; k < 3; k++) {
      const cx = r() * W, cy = y0 + ringH * (0.3 + r() * 0.4);
      const rad = ringH * (0.8 + r());
      const grd = ng.createRadialGradient(cx, cy, 0, cx, cy, rad);
      grd.addColorStop(0, 'rgba(128,140,255,0.5)'); grd.addColorStop(1, 'rgba(128,128,255,0)');
      ng.fillStyle = grd; ng.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
    }
  }
  // brushed grain (albedo + roughness)
  for (let i = 0; i < 5000; i++) {
    const x = r() * W, y = r() * H, len = 30 + r() * 160;
    const a = 0.02 + r() * 0.05;
    const hi = r() > 0.5;
    g.strokeStyle = hi ? `rgba(255,255,255,${a})` : `rgba(80,84,90,${a})`;
    g.lineWidth = 1;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + (r() - 0.5) * 2, y + len); g.stroke();
    og.strokeStyle = `rgba(0,${hi ? 40 : 130},255,${a * 2})`;
    og.beginPath(); og.moveTo(x, y); og.lineTo(x, y + len); og.stroke();
  }
  // horizontal weld rings: bright heat-affected band + raised bead
  for (let i = 0; i <= rings; i++) {
    const y = Math.round(i * ringH);
    g.fillStyle = 'rgba(150,138,118,0.55)'; g.fillRect(0, y - 2, W, 4);
    g.fillStyle = 'rgba(214,196,160,0.22)'; g.fillRect(0, y - 6, W, 3);
    g.fillStyle = 'rgba(140,150,190,0.16)'; g.fillRect(0, y + 3, W, 3);
    og.fillStyle = 'rgb(0,175,255)'; og.fillRect(0, y - 3, W, 6);
    ng.fillStyle = 'rgb(128,172,236)'; ng.fillRect(0, y - 4, W, 3);
    ng.fillStyle = 'rgb(128,86,236)'; ng.fillRect(0, y + 1, W, 3);
  }
  // heat tint and soot toward the bottom
  const soot = opts.soot ?? 0.5;
  if (soot > 0) {
    const grad = g.createLinearGradient(0, H, 0, H * 0.82);
    grad.addColorStop(0, `rgba(48,40,34,${0.75 * soot})`); grad.addColorStop(1, 'rgba(48,40,34,0)');
    g.fillStyle = grad; g.fillRect(0, H * 0.82, W, H * 0.18);
    for (let i = 0; i < 160; i++) {
      const x = r() * W, len = H * (0.04 + r() * 0.14);
      g.strokeStyle = `rgba(40,34,30,${0.1 + r() * 0.25 * soot})`;
      g.lineWidth = 2 + r() * 6;
      g.beginPath(); g.moveTo(x, H); g.lineTo(x + (r() - 0.5) * 6, H - len); g.stroke();
    }
    const ograd = og.createLinearGradient(0, H, 0, H * 0.85);
    ograd.addColorStop(0, `rgba(0,230,120,${0.8 * soot})`); ograd.addColorStop(1, 'rgba(0,230,120,0)');
    og.fillStyle = ograd; og.fillRect(0, H * 0.85, W, H * 0.15);
  }
  if (opts.heatTint) {
    const grad = g.createLinearGradient(0, H * 0.97, 0, H * 0.86);
    grad.addColorStop(0, 'rgba(120,80,150,0.25)'); grad.addColorStop(0.5, 'rgba(190,150,80,0.18)'); grad.addColorStop(1, 'rgba(190,150,80,0)');
    g.fillStyle = grad; g.fillRect(0, H * 0.86, W, H * 0.11);
  }
  // residual-propellant frost: white, rough, non-metallic, with a ragged top edge
  if (opts.frost) {
    const [f0, f1] = opts.frost;
    const yTop = H * (1 - f1), yBot = H * (1 - f0);
    for (let x = 0; x < W; x += 4) {
      const edge = yTop + Math.sin(x * 0.013 + seed) * 18 + Math.sin(x * 0.051) * 9 + r() * 10;
      const a = 0.32 + 0.22 * Math.sin(x * 0.007 + 2) + 0.12 * Math.sin(x * 0.043);
      g.fillStyle = `rgba(236,240,244,${a})`; g.fillRect(x, edge, 4, yBot - edge);
      og.fillStyle = `rgba(0,235,25,${a})`; og.fillRect(x, edge, 4, yBot - edge);
    }
    for (let i = 0; i < 1400; i++) {
      const x = r() * W, y = yTop + r() * (yBot - yTop);
      g.fillStyle = `rgba(${r() > 0.5 ? 255 : 200},${r() > 0.5 ? 255 : 210},255,${0.15 + r() * 0.3})`;
      g.fillRect(x, y, 2 + r() * 6, 1 + r() * 3);
    }
  }
  return {
    map: tex(c),
    orm: tex(oc, { srgb: false }),
    normal: tex(nc, { srgb: false }),
  };
}

/** Hexagonal black heat-shield tiles with tone variation, gaps and a few lighter tiles. */
export function tileTextures(seed = 3) {
  const W = 1024, H = 1024;
  const [c, g] = canvas(W, H);
  const [nc, ng] = canvas(W, H);
  const [oc, og] = canvas(W, H);
  const r = rng(seed);
  g.fillStyle = '#050506'; g.fillRect(0, 0, W, H);
  ng.fillStyle = '#8080ff'; ng.fillRect(0, 0, W, H);
  og.fillStyle = 'rgb(0,235,0)'; og.fillRect(0, 0, W, H);
  // Hex grid that tiles exactly: 32 columns x 21.33 rows... use exact multiples.
  const cols = 32;
  const hw = W / cols; // hex width (flat-to-flat)
  const s = hw / Math.sqrt(3);
  const vh = 1.5 * s;
  const rows = Math.round(H / vh / 2) * 2;
  const vstep = H / rows;
  for (let row = -1; row <= rows; row++) {
    for (let col = -1; col <= cols; col++) {
      const cx = col * hw + (row % 2 ? hw / 2 : 0), cy = row * vstep;
      const roll = r();
      const l = roll > 0.997 ? 70 + Math.floor(r() * 30) : 14 + Math.floor(r() * 20);
      const tone = roll > 0.997 ? `rgb(${l},${l - 3},${l - 8})` : `rgb(${l},${l},${l + 3})`;
      g.fillStyle = tone;
      g.beginPath();
      for (let k = 0; k < 6; k++) {
        const a = Math.PI / 6 + (k * Math.PI) / 3;
        const x = cx + Math.cos(a) * (s - 1.1), y = cy + Math.sin(a) * (s - 1.1) * (vstep / vh);
        k ? g.lineTo(x, y) : g.moveTo(x, y);
      }
      g.closePath(); g.fill();
      const rough = 200 + Math.floor(r() * 50);
      og.fillStyle = `rgb(0,${rough},0)`;
      og.beginPath(); og.arc(cx, cy, s - 2, 0, Math.PI * 2); og.fill();
      const grd = ng.createRadialGradient(cx, cy, s * 0.5, cx, cy, s);
      grd.addColorStop(0, '#8080ff'); grd.addColorStop(1, '#7070f0');
      ng.fillStyle = grd;
      ng.beginPath(); ng.arc(cx, cy, s - 0.5, 0, Math.PI * 2); ng.fill();
    }
  }
  return { map: tex(c), normal: tex(nc, { srgb: false }), orm: tex(oc, { srgb: false }) };
}

/** Hazard stripes for the catch rails. */
export function stripeTexture() {
  const [c, g] = canvas(256, 64);
  g.fillStyle = '#f2c230'; g.fillRect(0, 0, 256, 64);
  g.fillStyle = '#16181a';
  for (let x = -64; x < 256 + 64; x += 64) {
    g.beginPath(); g.moveTo(x, 64); g.lineTo(x + 32, 64); g.lineTo(x + 64, 0); g.lineTo(x + 32, 0); g.closePath(); g.fill();
  }
  return tex(c, { repeat: [3, 1] });
}

export function concreteTexture(seed = 5) {
  const S = 512;
  const [c, g] = canvas(S, S);
  const r = rng(seed);
  g.fillStyle = '#9b9891'; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 9000; i++) {
    const l = 140 + Math.floor(r() * 70);
    g.fillStyle = `rgba(${l},${l},${l - 5},0.18)`;
    g.fillRect(r() * S, r() * S, 1 + r() * 3, 1 + r() * 3);
  }
  for (let i = 0; i < 30; i++) {
    const x = r() * S, y = r() * S, rad = 20 + r() * 70;
    const grd = g.createRadialGradient(x, y, 0, x, y, rad);
    grd.addColorStop(0, `rgba(90,86,80,${0.05 + r() * 0.12})`); grd.addColorStop(1, 'rgba(90,86,80,0)');
    g.fillStyle = grd; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  g.strokeStyle = 'rgba(70,70,68,0.28)'; g.lineWidth = 1.5;
  for (let i = 0; i <= 4; i++) {
    g.beginPath(); g.moveTo(0, (i * S) / 4); g.lineTo(S, (i * S) / 4); g.stroke();
    g.beginPath(); g.moveTo((i * S) / 4, 0); g.lineTo((i * S) / 4, S); g.stroke();
  }
  return tex(c, { repeat: [1, 1] });
}

/** Tileable water normal map built from summed sine waves. */
export function waterNormalTexture(seed = 21, scale = 0.03) {
  const S = 256;
  const [c, g] = canvas(S, S);
  const img = g.createImageData(S, S);
  const waves = [];
  const r = rng(seed);
  // many waves with random directions and a falling spectrum, so the tile has no visible lattice
  for (let i = 0; i < 64; i++) {
    const kx = Math.round((r() - 0.5) * 40), ky = Math.round((r() - 0.45) * 34);
    const k = Math.hypot(kx, ky) || 1;
    waves.push({ kx: kx || 1, ky, a: (0.4 + r()) * 2.2 / Math.pow(1 + k * 0.35, 1.5), p: r() * Math.PI * 2 });
  }
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    let dx = 0, dy = 0;
    for (const w of waves) {
      const ph = ((w.kx * x + w.ky * y) / S) * Math.PI * 2 + w.p;
      const cph = Math.cos(ph) * w.a;
      dx += cph * w.kx; dy += cph * w.ky;
    }
    const nx = -dx * scale, ny = -dy * scale;
    const len = Math.hypot(nx, ny, 1);
    const i = (y * S + x) * 4;
    img.data[i] = ((nx / len) * 0.5 + 0.5) * 255;
    img.data[i + 1] = ((ny / len) * 0.5 + 0.5) * 255;
    img.data[i + 2] = ((1 / len) * 0.5 + 0.5) * 255;
    img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return tex(c, { srgb: false });
}

/** Soft, slightly lumpy sprite for smoke and steam. */
export function smokeSprite(seed = 9) {
  const S = 128;
  const [c, g] = canvas(S, S);
  const r = rng(seed);
  for (let i = 0; i < 26; i++) {
    const a = r() * Math.PI * 2, d = r() * S * 0.22;
    const x = S / 2 + Math.cos(a) * d, y = S / 2 + Math.sin(a) * d;
    const rad = S * (0.16 + r() * 0.2);
    const grd = g.createRadialGradient(x, y, 0, x, y, rad);
    grd.addColorStop(0, 'rgba(255,255,255,0.32)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd; g.fillRect(0, 0, S, S);
  }
  // fade the square edges
  const img = g.getImageData(0, 0, S, S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const d = Math.hypot(x - S / 2, y - S / 2) / (S / 2);
    const k = Math.max(0, 1 - d * d);
    img.data[(y * S + x) * 4 + 3] *= k;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Soft round sprite for sparks and glows. */
export function softSprite() {
  const S = 128;
  const [c, g] = canvas(S, S);
  const grd = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.25, 'rgba(255,255,255,0.6)');
  grd.addColorStop(0.6, 'rgba(255,255,255,0.12)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd; g.fillRect(0, 0, S, S);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Cumulus puff: lumpy, bright top, flatter grey base. Alpha in A, lighting in R. */
export function cloudSprite(seed = 5) {
  const S = 256;
  const [c, g] = canvas(S, S);
  const r = rng(seed);
  for (let i = 0; i < 70; i++) {
    const x = S * (0.18 + r() * 0.64), y = S * (0.25 + r() * 0.42);
    const rad = S * (0.07 + r() * 0.13) * (1 - Math.abs(x / S - 0.5));
    const grd = g.createRadialGradient(x, y, 0, x, y, rad);
    grd.addColorStop(0, 'rgba(255,255,255,0.9)');
    grd.addColorStop(0.7, 'rgba(255,255,255,0.5)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd; g.fillRect(0, 0, S, S);
  }
  const img = g.getImageData(0, 0, S, S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = (y * S + x) * 4;
    let a = img.data[i + 3] / 255;
    const base = 1 - Math.min(1, Math.max(0, (y / S - 0.62) / 0.06)); // flat bottom
    const side = Math.max(0, 1 - Math.pow(Math.abs(x / S - 0.5) * 2.1, 4));
    a = Math.min(1, a * 1.6) * base * side;
    const light = Math.min(1, Math.max(0, 1.15 - (y / S) * 1.2));
    img.data[i] = img.data[i + 1] = img.data[i + 2] = Math.round(light * 255);
    img.data[i + 3] = Math.round(a * 255);
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  return t;
}

/**
 * Tileable close-up ground detail (about 7 m across): sandy soil grain, pebbles,
 * bare patches and grass tufts. Stored as a linear multiplier around 0.5 with a
 * slight tint, so the ground shader can scale whatever colour the land map gives.
 */
export function groundDetailTexture(seed = 61) {
  const S = 512;
  const [c, g] = canvas(S, S);
  const r = rng(seed);
  const img = g.createImageData(S, S);
  for (let i = 0; i < S * S; i++) {
    const v = 118 + (r() - 0.5) * 36;
    img.data[i * 4] = v + 3; img.data[i * 4 + 1] = v; img.data[i * 4 + 2] = v - 4; img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  // draw with wrap-around so the tile repeats seamlessly
  const wrap = (fn) => { for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) { g.save(); g.translate(ox, oy); fn(); g.restore(); } };
  const blot = (x, y, rad, col) => wrap(() => {
    const grd = g.createRadialGradient(x, y, 0, x, y, rad);
    grd.addColorStop(0, col); grd.addColorStop(1, col.replace(/[\d.]+\)$/, '0)'));
    g.fillStyle = grd; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  });
  for (let i = 0; i < 70; i++) blot(r() * S, r() * S, 20 + r() * 70, r() < 0.5 ? 'rgba(150,140,118,0.35)' : 'rgba(92,90,74,0.3)');
  for (let i = 0; i < 900; i++) { // pebbles and shell bits
    const x = r() * S, y = r() * S, s = 0.8 + r() * 2.2;
    const v = r() < 0.6 ? 160 + r() * 50 : 70 + r() * 30;
    wrap(() => { g.fillStyle = `rgba(${v},${v - 6},${v - 14},0.8)`; g.beginPath(); g.ellipse(x, y, s, s * (0.6 + r() * 0.4), r() * 3, 0, 6.3); g.fill(); });
  }
  // grass tufts: blades fanning from a base, a shadow under each
  for (let i = 0; i < 260; i++) {
    const x = r() * S, y = r() * S, n = 8 + Math.floor(r() * 18), len = 8 + r() * 22;
    const dry = r() < 0.45;
    blot(x + 3, y + 3, len * 0.8, 'rgba(40,40,30,0.35)');
    wrap(() => {
      g.lineCap = 'round';
      for (let k = 0; k < n; k++) {
        const a = r() * Math.PI * 2, l = len * (0.5 + r() * 0.5);
        const gr = dry ? [150 + r() * 40, 135 + r() * 30, 90 + r() * 20] : [70 + r() * 40, 88 + r() * 40, 40 + r() * 20];
        g.strokeStyle = `rgba(${gr[0] | 0},${gr[1] | 0},${gr[2] | 0},0.9)`;
        g.lineWidth = 1 + r() * 1.4;
        g.beginPath(); g.moveTo(x, y);
        g.quadraticCurveTo(x + Math.cos(a) * l * 0.5, y + Math.sin(a) * l * 0.5 - 2, x + Math.cos(a) * l, y + Math.sin(a) * l);
        g.stroke();
      }
    });
  }
  return tex(c, { srgb: false, aniso: 8 });
}

/**
 * Tileable mid-scale ground pattern (about 60 m across): organic patches of bare sand,
 * grass, dark scrub and damp hollows. Linear multiplier around 0.5, like groundDetailTexture.
 */
export function groundPatchTexture(seed = 73) {
  const S = 512;
  const [c, g] = canvas(S, S);
  const r = rng(seed);
  g.fillStyle = 'rgb(118,118,118)';
  g.fillRect(0, 0, S, S);
  const wrap = (fn) => { for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) { g.save(); g.translate(ox, oy); fn(); g.restore(); } };
  const blot = (x, y, rad, rgb, a) => wrap(() => {
    const grd = g.createRadialGradient(x, y, 0, x, y, rad);
    grd.addColorStop(0, `rgba(${rgb},${a})`); grd.addColorStop(0.55, `rgba(${rgb},${a * 0.7})`); grd.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = grd; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  });
  // patches made of many overlapping blots so their edges are ragged, not round
  const patch = (x, y, size, rgb, a, n) => { for (let i = 0; i < n; i++) blot(x + (r() - 0.5) * size, y + (r() - 0.5) * size, size * (0.12 + r() * 0.25), rgb, a); };
  for (let i = 0; i < 26; i++) patch(r() * S, r() * S, 60 + r() * 120, '160,150,122', 0.22, 14); // bare sand
  for (let i = 0; i < 30; i++) patch(r() * S, r() * S, 40 + r() * 90, '92,108,70', 0.22, 12);   // grass
  for (let i = 0; i < 22; i++) patch(r() * S, r() * S, 20 + r() * 60, '50,58,38', 0.3, 10);     // scrub
  for (let i = 0; i < 10; i++) patch(r() * S, r() * S, 30 + r() * 60, '84,86,82', 0.25, 8);      // damp hollows
  for (let i = 0; i < 1400; i++) blot(r() * S, r() * S, 2 + r() * 6, r() < 0.5 ? '60,68,44' : '150,142,118', 0.35); // single shrubs, sand spots
  return tex(c, { srgb: false, aniso: 8 });
}
