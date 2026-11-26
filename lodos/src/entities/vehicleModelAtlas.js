// Shared 1024×512 canvas atlas for every vehicle "detail" mesh (entities/vehicleModels.js): licence-plate slots,
// livery lettering (TAKSİ, POLİS, unit number, KERVAN LOJİSTİK, AMBULANS, İTFAİYE), the taxi checker band and two grille patterns.
// One texture for all vehicles keeps the detail shader program and its sampler shared.
//   ATLAS            uv rectangles { u0, v0, u1, v1 } (v0 = bottom) of the static regions + WHITE texel
//   PLATE            plate-slot metrics in uv space (slot 0 origin, size, columns)
//   getAtlasTexture() lazily created THREE.CanvasTexture
//   allocPlate(text) → slot index (draws the plate), freePlate(slot), plateOffset(slot, outVec2)
//   randomPlate(seed) → a plausible fictional plate string ("34 LDS 417")
import * as THREE from 'three';

const W = 1024, H = 512;
const rect = (x, y, w, h, pad = 1) => ({ u0: (x + pad) / W, u1: (x + w - pad) / W, v0: 1 - (y + h - pad) / H, v1: 1 - (y + pad) / H });

const PLATE_W = 128, PLATE_H = 32, PLATE_COLS = 8, PLATE_ROWS = 6;
const R_LOGO = [0, 192, 512, 224], R_POLICE = [512, 192, 320, 80], R_TAXI = [512, 272, 192, 64], R_UNIT = [704, 272, 128, 64];
const R_AMB = [512, 368, 320, 72], R_FIRE = [512, 440, 320, 72];   // job liveries (gameplay/jobs.js vehicles)
const R_CHECK = [512, 336, 256, 32], R_MESH = [832, 192, 128, 128], R_SLATS = [832, 320, 128, 128], R_WHITE = [984, 472, 32, 32];

export const ATLAS = {
  logo: rect(...R_LOGO), police: rect(...R_POLICE, 2), taxi: rect(...R_TAXI, 2), unit: rect(...R_UNIT, 2),
  checker: rect(...R_CHECK, 0.5), ambulance: rect(...R_AMB, 2), fire: rect(...R_FIRE, 2), mesh: rect(...R_MESH, 2), slats: rect(...R_SLATS, 2),
  white: { u: (R_WHITE[0] + 16) / W, v: 1 - (R_WHITE[1] + 16) / H },
};
/** Plate quads use uv = (2 + s * PLATE.w, t * PLATE.h); the shader subtracts 2 and adds the per-vehicle slot offset. */
export const PLATE = { w: (PLATE_W - 4) / W, h: (PLATE_H - 4) / H, flag: 2 };

let canvas = null, ctx = null, texture = null;
const freeSlots = [];
let nextSlot = 0;

const FONT = '"Barlow Condensed", "Arial Narrow", "Helvetica Neue", Arial, sans-serif';

function drawStatic(g) {
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#fff'; g.fillRect(R_WHITE[0] - 8, R_WHITE[1] - 8, 48, 48);
  g.textAlign = 'center'; g.textBaseline = 'middle';

  // --- KERVAN LOJİSTİK (cargo box side): white panel, teal wave mark, navy lettering
  {
    const [x, y, w, h] = R_LOGO;
    g.fillStyle = '#f1f0ea'; g.fillRect(x, y, w, h);
    g.fillStyle = '#12808a'; g.fillRect(x, y + h - 34, w, 34);
    g.fillStyle = '#e8862a'; g.fillRect(x, y + h - 42, w, 8);
    g.save(); g.translate(x + 74, y + 86);
    g.fillStyle = '#12808a';
    for (let i = 0; i < 3; i++) {                           // three stacked chevrons = caravan mark
      g.beginPath(); g.moveTo(-46 + i * 26, 34); g.lineTo(-20 + i * 26, -34); g.lineTo(-4 + i * 26, -34); g.lineTo(-30 + i * 26, 34); g.closePath(); g.fill();
    }
    g.restore();
    g.fillStyle = '#14233f'; g.font = `700 86px ${FONT}`; g.textAlign = 'left';
    g.fillText('KERVAN', x + 140, y + 70, 350);
    g.fillStyle = '#12808a'; g.font = `600 50px ${FONT}`;
    g.fillText('LOJİSTİK', x + 144, y + 134, 240);
    g.fillStyle = '#5b6470'; g.font = `500 20px ${FONT}`;
    g.fillText('İstanbul  •  0 800 537 82 6', x + 146, y + 172, 340);
    g.textAlign = 'center';
  }
  // --- POLİS (white on transparent-black: the patch is drawn with a white vertex colour over the blue door)
  {
    const [x, y, w, h] = R_POLICE;
    g.fillStyle = '#10245a'; g.fillRect(x, y, w, h);
    g.fillStyle = '#ffffff'; g.font = `700 76px ${FONT}`;
    g.fillText('POLİS', x + w / 2, y + h / 2 + 4, w - 24);
  }
  {
    const [x, y, w, h] = R_UNIT;
    g.fillStyle = '#f4f5f6'; g.fillRect(x, y, w, h);
    g.fillStyle = '#10245a'; g.font = `700 50px ${FONT}`;
    g.fillText('35-417', x + w / 2, y + h / 2 + 3, w - 14);
  }
  // --- TAKSİ roof sign
  {
    const [x, y, w, h] = R_TAXI;
    g.fillStyle = '#ffd21f'; g.fillRect(x, y, w, h);
    g.fillStyle = '#111'; g.font = `700 56px ${FONT}`;
    g.fillText('TAKSİ', x + w / 2, y + h / 2 + 3, w - 20);
  }
  // --- AMBULANS (red on white, red rule) / İTFAİYE (white on red, yellow reflective rule): job vehicle side panels
  {
    const [x, y, w, h] = R_AMB;
    g.fillStyle = '#f6f6f3'; g.fillRect(x, y, w, h);
    g.fillStyle = '#c8102e'; g.fillRect(x, y + h - 12, w, 12);
    g.fillRect(x + 14, y + 14, 12, 34); g.fillRect(x + 3, y + 25, 34, 12);
    g.font = `700 58px ${FONT}`; g.fillText('AMBULANS', x + w / 2 + 18, y + h / 2 - 4, w - 70);
  }
  {
    const [x, y, w, h] = R_FIRE;
    g.fillStyle = '#b3121a'; g.fillRect(x, y, w, h);
    g.fillStyle = '#f2d21b'; g.fillRect(x, y + h - 12, w, 12);
    g.fillStyle = '#ffffff'; g.font = `700 48px ${FONT}`; g.fillText('İTFAİYE', x + w / 2, y + h / 2 + 1, w - 30);
  }
  // --- checker band (2 rows × 16 columns)
  {
    const [x, y, w, h] = R_CHECK;
    const c = w / 16;
    for (let r = 0; r < 2; r++) for (let i = 0; i < 16; i++) { g.fillStyle = (i + r) % 2 ? '#111111' : '#ffd21f'; g.fillRect(x + i * c, y + r * (h / 2), c, h / 2); }
  }
  // --- grille patterns (dark, slightly reflective cells)
  {
    const [x, y, w, h] = R_MESH;
    g.fillStyle = '#3a3d42'; g.fillRect(x, y, w, h);
    g.fillStyle = '#060607';
    const n = 16, c = w / n;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const cx = x + (i + (j % 2 ? 0.5 : 0)) * c, cy = y + (j + 0.5) * c;
      g.beginPath();
      for (let k = 0; k < 6; k++) { const a = (k / 6) * Math.PI * 2; g.lineTo(cx + Math.cos(a) * c * 0.42, cy + Math.sin(a) * c * 0.48); }
      g.closePath(); g.fill();
    }
  }
  {
    const [x, y, w, h] = R_SLATS;
    g.fillStyle = '#050506'; g.fillRect(x, y, w, h);
    const n = 8, c = h / n;
    for (let j = 0; j < n; j++) {
      const gr = g.createLinearGradient(0, y + j * c, 0, y + (j + 1) * c);
      gr.addColorStop(0, '#4a4e54'); gr.addColorStop(0.3, '#26282c'); gr.addColorStop(0.55, '#060607'); gr.addColorStop(1, '#060607');
      g.fillStyle = gr; g.fillRect(x, y + j * c, w, c);
    }
  }
}

function drawPlate(slot, text) {
  const x = (slot % PLATE_COLS) * PLATE_W, y = Math.floor(slot / PLATE_COLS) * PLATE_H;
  const g = ctx;
  g.fillStyle = '#16181b'; g.fillRect(x, y, PLATE_W, PLATE_H);
  g.fillStyle = '#f6f6f2'; g.fillRect(x + 2, y + 2, PLATE_W - 4, PLATE_H - 4);
  g.fillStyle = '#1c3f9c'; g.fillRect(x + 2, y + 2, 13, PLATE_H - 4);
  g.fillStyle = '#ffffff'; g.font = `700 8px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('LK', x + 8.5, y + PLATE_H - 8);
  g.fillStyle = '#121316'; g.font = `700 25px ${FONT}`;
  g.fillText(text, x + 15 + (PLATE_W - 19) / 2, y + PLATE_H / 2 + 1.5, PLATE_W - 24);
}

function ensure() {
  if (canvas) return;
  canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
  ctx = canvas.getContext('2d');
  drawStatic(ctx);
  texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.name = 'vehicle-atlas';
}

export function getAtlasTexture() { ensure(); return texture; }

/** Reserve a plate slot and draw `text` into it. Slots are recycled (freePlate); when all are taken the oldest are reused. */
export function allocPlate(text) {
  ensure();
  const slot = freeSlots.length ? freeSlots.pop() : (nextSlot++ % (PLATE_COLS * PLATE_ROWS));
  drawPlate(slot, String(text || '').toUpperCase().slice(0, 11));
  texture.needsUpdate = true;
  return slot;
}
export function freePlate(slot) { if (slot >= 0 && freeSlots.indexOf(slot) < 0) freeSlots.push(slot); }
export function plateOffset(slot, out) {
  out.set(((slot % PLATE_COLS) * PLATE_W + 2) / W, 1 - (Math.floor(slot / PLATE_COLS) * PLATE_H + PLATE_H - 2) / H);
  return out;
}

const LETTERS = 'ABCDEFGHJKLMNPRSTUVYZ';
let plateCounter = 0;
/** Fictional İstanbul plate, e.g. "34 LDK 417". */
export function randomPlate(seed) {
  let s = (seed === undefined ? (plateCounter = (plateCounter + 1) | 0) * 2654435761 : seed * 2654435761) >>> 0;
  const next = (n) => { s = (Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) >>> 0; return s % n; };
  const l = () => LETTERS[next(LETTERS.length)];
  const letters = next(3) === 0 ? l() + l() : l() + l() + l();
  return `34 ${letters} ${String(10 + next(letters.length === 2 ? 9990 : 990))}`;
}
