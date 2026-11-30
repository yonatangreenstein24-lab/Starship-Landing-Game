// Procedural canvas textures, so the build stays a single self-contained file.
import * as THREE from 'three';

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')];
}

// Deterministic pseudo-random for texture detail.
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function tex(c, { repeat = [1, 1], srgb = true, aniso = 8 } = {}) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat[0], repeat[1]);
  t.anisotropy = aniso;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Stainless steel: weld rings, faint vertical grain, a few panel tints. u = around, v = along. */
export function steelTextures(rings = 36, seed = 7) {
  const W = 512, H = 1024;
  const [c, g] = canvas(W, H);
  const [rc, rg] = canvas(W, H);
  const r = rng(seed);
  g.fillStyle = '#c9ccce'; g.fillRect(0, 0, W, H);
  rg.fillStyle = '#5a5a5a'; rg.fillRect(0, 0, W, H);
  // panel tint variation between rings
  for (let i = 0; i < rings; i++) {
    const y0 = (i / rings) * H, y1 = ((i + 1) / rings) * H;
    const cols = 3 + Math.floor(r() * 2);
    for (let j = 0; j < cols; j++) {
      const x0 = (j / cols) * W + r() * 20;
      const l = 196 + Math.floor(r() * 26);
      g.fillStyle = `rgb(${l},${l + 2},${l + 4})`;
      g.fillRect(x0, y0, W / cols + 2, y1 - y0);
      const rr = 70 + Math.floor(r() * 40);
      rg.fillStyle = `rgb(${rr},${rr},${rr})`;
      rg.fillRect(x0, y0, W / cols + 2, y1 - y0);
    }
  }
  // grain
  for (let i = 0; i < 2200; i++) {
    const x = r() * W, y = r() * H, len = 20 + r() * 120;
    const a = 0.03 + r() * 0.05;
    g.strokeStyle = `rgba(${r() > 0.5 ? 255 : 90},${r() > 0.5 ? 255 : 95},${r() > 0.5 ? 255 : 100},${a})`;
    g.lineWidth = 1;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + (r() - 0.5) * 3, y + len); g.stroke();
  }
  // weld rings and a vertical seam
  for (let i = 0; i <= rings; i++) {
    const y = (i / rings) * H;
    g.fillStyle = 'rgba(110,104,96,0.32)'; g.fillRect(0, y - 1, W, 2);
    g.fillStyle = 'rgba(255,244,225,0.18)'; g.fillRect(0, y + 1, W, 1);
    rg.fillStyle = '#9a9a9a'; rg.fillRect(0, y - 1.5, W, 3);
  }
  g.fillStyle = 'rgba(110,105,98,0.4)'; g.fillRect(W * 0.62, 0, 2, H);
  // soot/heat streaks near one end (v = 0 is the engine end)
  const grad = g.createLinearGradient(0, H, 0, H * 0.8);
  grad.addColorStop(0, 'rgba(60,52,44,0.55)'); grad.addColorStop(1, 'rgba(60,52,44,0)');
  g.fillStyle = grad; g.fillRect(0, H * 0.8, W, H * 0.2);
  return { map: tex(c), rough: tex(rc, { srgb: false }) };
}

/** Hexagonal black heat-shield tiles with slight tone variation and the odd white replacement tile. */
export function tileTextures(seed = 3) {
  const W = 1024, H = 1024;
  const [c, g] = canvas(W, H);
  const [nc, ng] = canvas(W, H);
  const r = rng(seed);
  g.fillStyle = '#0b0c0d'; g.fillRect(0, 0, W, H);
  ng.fillStyle = '#8080ff'; ng.fillRect(0, 0, W, H);
  const s = 15; // hex radius (px)
  const hw = Math.sqrt(3) * s, vh = 1.5 * s;
  for (let row = -1; row < H / vh + 1; row++) {
    for (let col = -1; col < W / hw + 1; col++) {
      const cx = col * hw + (row % 2 ? hw / 2 : 0), cy = row * vh;
      const roll = r();
      const l = roll > 0.995 ? 210 : 16 + Math.floor(r() * 18);
      g.fillStyle = roll > 0.995 ? `rgb(${l},${l},${l - 6})` : `rgb(${l},${l},${l + 2})`;
      g.beginPath();
      for (let k = 0; k < 6; k++) {
        const a = Math.PI / 6 + (k * Math.PI) / 3;
        const x = cx + Math.cos(a) * (s - 1.2), y = cy + Math.sin(a) * (s - 1.2);
        k ? g.lineTo(x, y) : g.moveTo(x, y);
      }
      g.closePath(); g.fill();
      // bevel in the normal map
      const grd = ng.createRadialGradient(cx - 3, cy - 3, 2, cx, cy, s);
      grd.addColorStop(0, '#8080ff'); grd.addColorStop(0.85, '#8080ff'); grd.addColorStop(1, '#6a6aff');
      ng.fillStyle = grd;
      ng.beginPath(); ng.arc(cx, cy, s - 1, 0, Math.PI * 2); ng.fill();
    }
  }
  return { map: tex(c), normal: tex(nc, { srgb: false }) };
}

/** Grid-fin waffle lattice (alpha). */
export function gridFinTexture() {
  const S = 256;
  const [c, g] = canvas(S, S);
  g.clearRect(0, 0, S, S);
  g.strokeStyle = '#3a3c3e'; g.lineWidth = 7;
  const n = 9;
  g.save(); g.translate(S / 2, S / 2); g.rotate(Math.PI / 4); g.translate(-S, -S);
  for (let i = 0; i <= n * 2; i++) {
    const p = (i / (n * 2)) * S * 2;
    g.beginPath(); g.moveTo(p, 0); g.lineTo(p, S * 2); g.stroke();
    g.beginPath(); g.moveTo(0, p); g.lineTo(S * 2, p); g.stroke();
  }
  g.restore();
  g.strokeStyle = '#2b2d2f'; g.lineWidth = 16; g.strokeRect(0, 0, S, S);
  const t = tex(c);
  return t;
}

/** Lattice truss panel (alpha) used on tower faces and arm sides. */
export function trussTexture(cells = 1) {
  const S = 256;
  const [c, g] = canvas(S, S);
  g.clearRect(0, 0, S, S);
  g.strokeStyle = '#ffffff'; g.lineCap = 'square';
  g.lineWidth = 18; g.strokeRect(9, 9, S - 18, S - 18);
  g.lineWidth = 9;
  g.beginPath(); g.moveTo(0, 0); g.lineTo(S, S); g.moveTo(S, 0); g.lineTo(0, S); g.stroke();
  g.lineWidth = 6; g.beginPath(); g.moveTo(0, S / 2); g.lineTo(S, S / 2); g.stroke();
  return tex(c, { repeat: [cells, 1] });
}

/** Hazard stripes for the catch rails. */
export function stripeTexture() {
  const [c, g] = canvas(256, 64);
  g.fillStyle = '#f2c230'; g.fillRect(0, 0, 256, 64);
  g.fillStyle = '#16181a';
  for (let x = -64; x < 256 + 64; x += 48) {
    g.beginPath(); g.moveTo(x, 64); g.lineTo(x + 24, 64); g.lineTo(x + 24 + 32, 0); g.lineTo(x + 32, 0); g.closePath(); g.fill();
  }
  return tex(c, { repeat: [3, 1] });
}

/** Coastal Texas scrubland: sand, low brush, tracks. */
export function groundTexture(seed = 11) {
  const S = 1024;
  const [c, g] = canvas(S, S);
  const r = rng(seed);
  g.fillStyle = '#b8a582'; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 9000; i++) {
    const x = r() * S, y = r() * S, rad = 2 + r() * 14;
    const tone = r();
    g.fillStyle = tone < 0.4 ? `rgba(122,118,78,${0.12 + r() * 0.2})` : tone < 0.7 ? `rgba(206,190,152,${0.1 + r() * 0.2})` : `rgba(150,128,96,${0.1 + r() * 0.15})`;
    g.beginPath(); g.arc(x, y, rad, 0, Math.PI * 2); g.fill();
  }
  for (let i = 0; i < 40; i++) {
    g.strokeStyle = `rgba(210,196,160,${0.1 + r() * 0.15})`; g.lineWidth = 2 + r() * 4;
    g.beginPath(); g.moveTo(r() * S, r() * S); g.bezierCurveTo(r() * S, r() * S, r() * S, r() * S, r() * S, r() * S); g.stroke();
  }
  return tex(c, { repeat: [40, 40] });
}

export function concreteTexture(seed = 5) {
  const S = 512;
  const [c, g] = canvas(S, S);
  const r = rng(seed);
  g.fillStyle = '#8f8d88'; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 6000; i++) {
    const l = 140 + Math.floor(r() * 60);
    g.fillStyle = `rgba(${l},${l},${l - 4},0.2)`;
    g.fillRect(r() * S, r() * S, 1 + r() * 3, 1 + r() * 3);
  }
  g.strokeStyle = 'rgba(60,60,58,0.22)'; g.lineWidth = 1.5;
  for (let i = 0; i <= 4; i++) {
    g.beginPath(); g.moveTo(0, (i * S) / 4); g.lineTo(S, (i * S) / 4); g.stroke();
    g.beginPath(); g.moveTo((i * S) / 4, 0); g.lineTo((i * S) / 4, S); g.stroke();
  }
  // scorch
  const grd = g.createRadialGradient(S / 2, S / 2, 10, S / 2, S / 2, S / 2);
  grd.addColorStop(0, 'rgba(30,26,22,0.0)'); grd.addColorStop(1, 'rgba(30,26,22,0)');
  g.fillStyle = grd; g.fillRect(0, 0, S, S);
  return tex(c, { repeat: [7, 7] });
}

/** Tileable water normal map built from summed sine waves. */
export function waterNormalTexture() {
  const S = 256;
  const [c, g] = canvas(S, S);
  const img = g.createImageData(S, S);
  const waves = [];
  const r = rng(21);
  for (let i = 0; i < 14; i++) {
    const kx = Math.round((r() - 0.5) * 12), ky = Math.round((r() - 0.5) * 12);
    waves.push({ kx: kx || 1, ky, a: 0.4 + r(), p: r() * Math.PI * 2 });
  }
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    let dx = 0, dy = 0;
    for (const w of waves) {
      const ph = ((w.kx * x + w.ky * y) / S) * Math.PI * 2 + w.p;
      const cph = Math.cos(ph) * w.a;
      dx += cph * w.kx; dy += cph * w.ky;
    }
    const nx = -dx * 0.03, ny = -dy * 0.03;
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

/** Soft round sprite for smoke and sparks. */
export function softSprite() {
  const S = 128;
  const [c, g] = canvas(S, S);
  const grd = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.35, 'rgba(255,255,255,0.55)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd; g.fillRect(0, 0, S, S);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Large-scale variation for the land: R = brightness, G = tidal-flat wetness. Tiles every few km. */
export function macroTexture(seed = 17) {
  const S = 512;
  const [c, g] = canvas(S, S);
  const r = rng(seed);
  g.fillStyle = 'rgb(128,0,0)'; g.fillRect(0, 0, S, S);
  // brightness blotches (wrap around so the texture tiles)
  const blob = (x, y, rad, col) => {
    for (const dx of [-S, 0, S]) for (const dy of [-S, 0, S]) {
      const grd = g.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, rad);
      grd.addColorStop(0, col); grd.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grd; g.beginPath(); g.arc(x + dx, y + dy, rad, 0, Math.PI * 2); g.fill();
    }
  };
  g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 70; i++) blob(r() * S, r() * S, 20 + r() * 70, `rgba(${40 + r() * 50},0,0,0.5)`);
  g.globalCompositeOperation = 'source-over';
  for (let i = 0; i < 50; i++) blob(r() * S, r() * S, 15 + r() * 60, `rgba(${60 + r() * 40},0,0,0.35)`);
  // tidal flats / lagoons
  g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 26; i++) blob(r() * S, r() * S, 12 + r() * 46, `rgba(0,${120 + r() * 120},0,0.55)`);
  g.globalCompositeOperation = 'source-over';
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Soft cumulus puff for billboard clouds. */
export function cloudTexture(seed = 9) {
  const S = 256;
  const [c, g] = canvas(S, S);
  const r = rng(seed);
  for (let i = 0; i < 46; i++) {
    const a = r() * Math.PI * 2, d = Math.pow(r(), 0.7) * S * 0.3;
    const x = S / 2 + Math.cos(a) * d * 1.3, y = S / 2 + Math.sin(a) * d * 0.6 + 10;
    const rad = S * (0.08 + r() * 0.14);
    const shade = 225 + Math.floor(r() * 30) - (y > S / 2 ? 30 : 0);
    const grd = g.createRadialGradient(x, y - rad * 0.2, 0, x, y, rad);
    grd.addColorStop(0, `rgba(${shade},${shade},${shade + 4},0.55)`);
    grd.addColorStop(1, `rgba(${shade},${shade},${shade + 4},0)`);
    g.fillStyle = grd; g.beginPath(); g.arc(x, y, rad, 0, Math.PI * 2); g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
