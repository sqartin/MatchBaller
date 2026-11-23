// fx atlases — small procedural sprite sheets drawn on a 2D canvas once at startup (no image files).
// Both sheets are DATA textures: R = coverage (alpha), G = "tone" (hot core for additive sprites, light/dark
// variation for lit ones). The shaders colour them, so one sheet serves every particle / decal colour.
//
//   SPRITE                      frame ids of the particle sheet (4 x 2 cells)
//   DECAL                       frame ids of the decal sheet (3 x 1 cells)
//   createParticleAtlas()       → THREE.CanvasTexture 512 x 256
//   createDecalAtlas()          → THREE.CanvasTexture 768 x 256
import * as THREE from 'three';
import { RNG } from '../core/rng.js';

export const SPRITE = Object.freeze({ SMOKE: 0, SPARK: 1, FLARE: 2, CHIP: 3, DROP: 4, FLAME: 5, LEAF: 6, RING: 7 });
export const ATLAS_COLS = 4;
export const ATLAS_ROWS = 2;
export const DECAL = Object.freeze({ bullet: 0, scorch: 1, oil: 2 });
export const DECAL_COLS = 3;

const TAU = Math.PI * 2;
const R = '255,0,0';
const G = '0,255,0';

function blob(g, x, y, r, rgb, a0, a1 = 0, mid = -1, aMid = 0) {
  const gr = g.createRadialGradient(x, y, 0, x, y, r);
  gr.addColorStop(0, `rgba(${rgb},${a0})`);
  if (mid >= 0) gr.addColorStop(mid, `rgba(${rgb},${aMid})`);
  gr.addColorStop(1, `rgba(${rgb},${a1})`);
  g.fillStyle = gr;
  g.fillRect(x - r, y - r, r * 2, r * 2);
}

/** Force the sprite to reach zero before the cell border (keeps mip levels from bleeding into neighbours). */
function vignette(g, s, inner, outer) {
  g.globalCompositeOperation = 'multiply';
  const gr = g.createRadialGradient(s / 2, s / 2, s * inner, s / 2, s / 2, s * outer);
  gr.addColorStop(0, '#fff');
  gr.addColorStop(1, '#000');
  g.fillStyle = gr;
  g.fillRect(0, 0, s, s);
  g.globalCompositeOperation = 'lighter';
}

function cell(g, s, col, row, draw) {
  g.save();
  g.translate(col * s, row * s);
  g.beginPath(); g.rect(0, 0, s, s); g.clip();
  g.globalCompositeOperation = 'lighter';
  draw(g, s);
  g.restore();
}

function finish(canvas) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace;
  tex.flipY = false;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

function newCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, w, h);
  return [c, g];
}

export function createParticleAtlas() {
  const S = 128;
  const [canvas, g] = newCanvas(S * ATLAS_COLS, S * ATLAS_ROWS);
  const rng = new RNG(0x51ed270b);

  // 0 — smoke puff: many soft lobes; G carries lumpy density used for self-shadowing
  cell(g, S, 0, 0, (c, s) => {
    for (let i = 0; i < 54; i++) {
      const a = rng.next() * TAU, d = Math.sqrt(rng.next()) * s * 0.25;
      blob(c, s / 2 + Math.cos(a) * d, s / 2 + Math.sin(a) * d, s * rng.range(0.12, 0.24), R, 0.13);
    }
    for (let i = 0; i < 16; i++) {
      const a = rng.next() * TAU, d = Math.sqrt(rng.next()) * s * 0.3;
      blob(c, s / 2 + Math.cos(a) * d, s / 2 + Math.sin(a) * d - s * 0.03, s * rng.range(0.08, 0.17), G, 0.3);
    }
    vignette(c, s, 0.26, 0.485);
  });

  // 1 — hard spark: tight hot core with a short halo (stretched along velocity by the shader)
  cell(g, S, 1, 0, (c, s) => {
    blob(c, s / 2, s / 2, s * 0.44, R, 1, 0, 0.3, 0.55);
    blob(c, s / 2, s / 2, s * 0.2, R, 1);
    blob(c, s / 2, s / 2, s * 0.22, G, 1);
  });

  // 2 — round flare: wide soft glow plus faint star streaks
  cell(g, S, 2, 0, (c, s) => {
    blob(c, s / 2, s / 2, s * 0.48, R, 0.45, 0, 0.4, 0.05);     // long faint tail: no visible disc edge after gamma
    blob(c, s / 2, s / 2, s * 0.3, R, 0.5);
    blob(c, s / 2, s / 2, s * 0.16, R, 0.8);
    for (let k = 0; k < 2; k++) {
      c.save();
      c.translate(s / 2, s / 2); c.rotate(k * Math.PI / 2 + 0.4); c.scale(1, 0.07);
      blob(c, 0, 0, s * 0.47, R, 0.4);
      c.restore();
    }
    blob(c, s / 2, s / 2, s * 0.13, G, 1);
  });

  // 3 — debris chip: crisp irregular shard with a light and a dark side
  cell(g, S, 3, 0, (c, s) => {
    const gr = c.createLinearGradient(s * 0.25, s * 0.2, s * 0.75, s * 0.8);
    gr.addColorStop(0, 'rgb(255,235,0)');
    gr.addColorStop(0.55, 'rgb(255,120,0)');
    gr.addColorStop(1, 'rgb(255,40,0)');
    c.fillStyle = gr;
    c.beginPath();
    const pts = [[0.5, 0.14], [0.8, 0.33], [0.74, 0.7], [0.48, 0.86], [0.2, 0.62], [0.27, 0.3]];
    pts.forEach(([x, y], i) => (i ? c.lineTo(x * s, y * s) : c.moveTo(x * s, y * s)));
    c.closePath(); c.fill();
  });

  // 4 — droplet: firm round bead with an off-centre highlight
  cell(g, S, 0, 1, (c, s) => {
    blob(c, s / 2, s / 2, s * 0.36, R, 1, 0, 0.6, 0.85);
    blob(c, s * 0.43, s * 0.42, s * 0.14, G, 0.9);
  });

  // 5 — flame lick: teardrop that narrows upward with a slight S curve
  cell(g, S, 1, 1, (c, s) => {
    for (let i = 0; i <= 13; i++) {
      const t = i / 13;
      const y = s * (0.74 - t * 0.56);
      const x = s * (0.5 + Math.sin(t * 3.4 + 0.5) * 0.045 * t);
      blob(c, x, y, s * (0.215 - t * 0.15), R, 0.3);
    }
    for (let i = 0; i <= 7; i++) {
      const t = i / 7;
      blob(c, s * 0.5, s * (0.74 - t * 0.28), s * (0.12 - t * 0.06), G, 0.3);
    }
    vignette(c, s, 0.3, 0.49);
  });

  // 6 — leaf: pointed oval with a midrib
  cell(g, S, 2, 1, (c, s) => {
    c.globalCompositeOperation = 'source-over';
    const gr = c.createLinearGradient(s * 0.3, 0, s * 0.7, 0);
    gr.addColorStop(0, 'rgb(255,215,0)');
    gr.addColorStop(1, 'rgb(255,110,0)');
    c.fillStyle = gr;
    c.beginPath();
    c.moveTo(s * 0.5, s * 0.1);
    c.quadraticCurveTo(s * 0.86, s * 0.45, s * 0.5, s * 0.9);
    c.quadraticCurveTo(s * 0.14, s * 0.45, s * 0.5, s * 0.1);
    c.fill();
    c.strokeStyle = 'rgb(255,45,0)'; c.lineWidth = s * 0.025;
    c.beginPath(); c.moveTo(s * 0.5, s * 0.14); c.lineTo(s * 0.5, s * 0.86); c.stroke();
  });

  // 7 — ring: thin soft annulus (shock waves, ripples)
  cell(g, S, 3, 1, (c, s) => {
    const gr = c.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s * 0.48);
    gr.addColorStop(0, `rgba(${R},0.05)`);
    gr.addColorStop(0.62, `rgba(${R},0.1)`);
    gr.addColorStop(0.84, `rgba(${R},1)`);
    gr.addColorStop(0.92, `rgba(${R},0.45)`);
    gr.addColorStop(1, `rgba(${R},0)`);
    c.fillStyle = gr;
    c.fillRect(0, 0, s, s);
    const g2 = c.createRadialGradient(s / 2, s / 2, s * 0.36, s / 2, s / 2, s * 0.46);
    g2.addColorStop(0, `rgba(${G},0)`);
    g2.addColorStop(0.5, `rgba(${G},0.8)`);
    g2.addColorStop(1, `rgba(${G},0)`);
    c.fillStyle = g2;
    c.fillRect(0, 0, s, s);
  });

  return finish(canvas);
}

export function createDecalAtlas() {
  const S = 256;
  const [canvas, g] = newCanvas(S * DECAL_COLS, S);
  const rng = new RNG(0x0dec4175);

  // 0 — bullet hole: dark puncture, pale chipped rim (G), hairline cracks
  cell(g, S, 0, 0, (c, s) => {
    for (let i = 0; i < 22; i++) {
      const a = rng.next() * TAU, d = s * rng.range(0.1, 0.24);
      const x = s / 2 + Math.cos(a) * d, y = s / 2 + Math.sin(a) * d, r = s * rng.range(0.05, 0.11);
      blob(c, x, y, r, R, 0.55, 0, 0.6, 0.4);
      blob(c, x, y, r, G, 0.5, 0, 0.6, 0.3);
    }
    c.lineCap = 'round';
    for (let i = 0; i < 7; i++) {
      let a = rng.next() * TAU, x = s / 2, y = s / 2;
      c.strokeStyle = `rgba(${R},0.75)`; c.lineWidth = s * 0.012;
      c.beginPath(); c.moveTo(x, y);
      const steps = rng.int(3, 5);
      for (let k = 0; k < steps; k++) {
        a += rng.range(-0.5, 0.5);
        const l = s * rng.range(0.05, 0.09);
        x += Math.cos(a) * l; y += Math.sin(a) * l;
        c.lineTo(x, y);
      }
      c.stroke();
    }
    c.globalCompositeOperation = 'source-over';
    // the hole itself: full coverage, zero tone
    const gr = c.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s * 0.15);
    gr.addColorStop(0, 'rgba(255,0,0,1)');
    gr.addColorStop(0.72, 'rgba(255,0,0,1)');
    gr.addColorStop(1, 'rgba(255,0,0,0)');
    c.fillStyle = gr;
    c.fillRect(0, 0, s, s);
    c.globalCompositeOperation = 'lighter';
    vignette(c, s, 0.3, 0.49);
  });

  // 1 — scorch mark: sooty irregular blot with radial streaks, a little warm grey toward the rim
  cell(g, S, 1, 0, (c, s) => {
    for (let i = 0; i < 70; i++) {
      const a = rng.next() * TAU, d = Math.pow(rng.next(), 0.7) * s * 0.3;
      blob(c, s / 2 + Math.cos(a) * d, s / 2 + Math.sin(a) * d, s * rng.range(0.06, 0.17), R, 0.2);
    }
    for (let i = 0; i < 26; i++) {
      const a = rng.next() * TAU;
      c.save();
      c.translate(s / 2, s / 2); c.rotate(a); c.scale(1, rng.range(0.05, 0.12));
      blob(c, s * rng.range(0.16, 0.26), 0, s * rng.range(0.12, 0.2), R, 0.5);
      c.restore();
    }
    for (let i = 0; i < 24; i++) {
      const a = rng.next() * TAU, d = s * rng.range(0.22, 0.38);
      blob(c, s / 2 + Math.cos(a) * d, s / 2 + Math.sin(a) * d, s * rng.range(0.05, 0.1), G, 0.35);
    }
    vignette(c, s, 0.3, 0.49);
  });

  // 2 — oil stain: puddle with a firm edge, satellite drips and a faint sheen (G)
  cell(g, S, 2, 0, (c, s) => {
    for (let i = 0; i < 11; i++) {
      const a = rng.next() * TAU, d = rng.next() * s * 0.15;
      blob(c, s / 2 + Math.cos(a) * d, s / 2 + Math.sin(a) * d, s * rng.range(0.1, 0.19), R, 1, 0, 0.82, 1);
    }
    for (let i = 0; i < 9; i++) {
      const a = rng.next() * TAU, d = s * rng.range(0.27, 0.38);
      blob(c, s / 2 + Math.cos(a) * d, s / 2 + Math.sin(a) * d, s * rng.range(0.012, 0.035), R, 1, 0, 0.7, 1);
    }
    for (let i = 0; i < 6; i++) {
      const a = rng.next() * TAU, d = rng.next() * s * 0.16;
      c.save();
      c.translate(s / 2 + Math.cos(a) * d, s / 2 + Math.sin(a) * d); c.rotate(rng.next() * TAU); c.scale(1, 0.45);
      blob(c, 0, 0, s * rng.range(0.05, 0.11), G, 0.45);
      c.restore();
    }
    vignette(c, s, 0.34, 0.49);
  });

  return finish(canvas);
}
