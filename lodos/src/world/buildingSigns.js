// Shop signage atlas + a tiny merged-mesh writer, shared by the POI shop fronts (buildingShopfronts.js) and the shop
// interiors (interiors.js / interiorRooms.js). Everything is procedural (canvas 2D + boxes), fictional brands only.
//
// API
//   getSignAtlas(lowEnd) → THREE.CanvasTexture     one canvas (1024 × 1536, half size on low-end), drawn once, cached
//   SIGN                                          uv rects { u0, v0, u1, v1 } by name: hastane, acil, burger, silah,
//                                                 butik, boya, tamir, polis, menu, poster_saglik, poster_silah,
//                                                 poster_moda, mirror, window, door, white (solid white texel), ring
//   class Kit                                     vertex-coloured geometry writer in a local frame
//     frame(x, y, z, yaw)                         local +z = (sin yaw, cos yaw) (three's rotateY), +x = (cos, −sin)
//     color(hex, k?)                              current vertex colour (sRGB hex × k)
//     box(x0, x1, y0, y1, z0, z1, uv?)            axis-aligned box in the local frame (uv rect for all faces, default white)
//     quad(x0, x1, y0, y1, z, uv, facing = 1)     sign quad in a local xy plane at depth z, facing ±z
//     quadX(x, z0, z1, y0, y1, uv, facing = 1)    sign quad in a local zy plane at x, facing ±x
//     floor(x0, x1, z0, z1, y, uv?)               upward quad
//     cyl(x, z, r, y0, y1, seg = 8)               capped cylinder (vertical)
//     cone(x, z, r, y0, y1, seg = 8)              cone with the tip at y1 (tip below the base when y1 < y0)
//     build() → BufferGeometry | null             position, normal, color, uv (indexed)
//     triangles
import * as THREE from 'three';
import { FOOD_ITEMS } from '../gameplay/activitiesShops.js';

const AW = 1024, AH = 1536, SW = 512, SH = 256;
const slot = (i, half = -1) => {
  const c = i % 2, r = (i / 2) | 0;
  let x0 = c * SW, x1 = x0 + SW;
  if (half === 0) x1 = x0 + SW / 2; else if (half === 1) x0 = x0 + SW / 2;
  const y0 = r * SH, y1 = y0 + SH;
  // canvas y grows downward; texture v grows upward (flipY)
  return { px: x0, py: y0, pw: x1 - x0, ph: y1 - y0, u0: x0 / AW, u1: x1 / AW, v0: 1 - y1 / AH, v1: 1 - y0 / AH };
};
export const SIGN = {
  hastane: slot(0), acil: slot(1), burger: slot(2), silah: slot(3), butik: slot(4), boya: slot(5), tamir: slot(6), polis: slot(7),
  menu: slot(8), poster_saglik: slot(9, 0), poster_silah: slot(9, 1), poster_moda: slot(10, 0), mirror: slot(10, 1),
  window: slot(11, 0), door: { ...slot(11, 1) }, white: null, ring: null,
};
// small sub-rects inside the last half slot: solid white texel block and a glow ring
{
  const d = SIGN.door, w = (px, py, pw, ph) => ({ px, py, pw, ph, u0: px / AW, u1: (px + pw) / AW, v0: 1 - (py + ph) / AH, v1: 1 - py / AH });
  SIGN.door = w(d.px, d.py, 128, 256);
  SIGN.white = w(d.px + 140, d.py + 10, 32, 32);
  SIGN.white = { ...SIGN.white, u0: (d.px + 148) / AW, u1: (d.px + 164) / AW, v0: 1 - (d.py + 34) / AH, v1: 1 - (d.py + 18) / AH };
  SIGN.ring = w(d.px + 128, d.py + 128, 128, 128);
}

let atlas = null, atlasLow = null;

function rr(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
function fitText(g, text, x, y, maxW, size, weight = 900, family = 'Arial, Helvetica, sans-serif') {
  let s = size;
  do { g.font = `${weight} ${s}px ${family}`; s -= 2; } while (g.measureText(text).width > maxW && s > 10);
  g.fillText(text, x, y);
}
function crescent(g, cx, cy, r, color, bg) {
  g.fillStyle = color; g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill();
  g.fillStyle = bg; g.beginPath(); g.arc(cx + r * 0.32, cy, r * 0.8, 0, Math.PI * 2); g.fill();
}
function burgerIcon(g, cx, cy, s) {
  g.fillStyle = '#f0a43a'; g.beginPath(); g.ellipse(cx, cy - s * 0.22, s * 0.62, s * 0.42, 0, Math.PI, 0); g.fill();
  g.fillStyle = '#fff3c4'; for (let i = 0; i < 6; i++) { g.beginPath(); g.ellipse(cx - s * 0.35 + i * s * 0.14, cy - s * 0.45 + (i % 2) * s * 0.08, s * 0.03, s * 0.018, 0.4, 0, Math.PI * 2); g.fill(); }
  g.fillStyle = '#5fc23a'; g.beginPath(); for (let i = 0; i <= 8; i++) { const x = cx - s * 0.66 + i * s * 0.165; g.lineTo(x, cy - s * 0.2 + (i % 2 ? s * 0.1 : 0)); } g.lineTo(cx + s * 0.66, cy - s * 0.12); g.lineTo(cx - s * 0.66, cy - s * 0.12); g.fill();
  g.fillStyle = '#ffd23f'; g.fillRect(cx - s * 0.64, cy - s * 0.13, s * 1.28, s * 0.09);
  g.fillStyle = '#6b3519'; rr(g, cx - s * 0.66, cy - s * 0.06, s * 1.32, s * 0.2, s * 0.08); g.fill();
  g.fillStyle = '#e8962f'; rr(g, cx - s * 0.62, cy + s * 0.16, s * 1.24, s * 0.2, s * 0.09); g.fill();
}
function rifle(g, cx, cy, len, ang, color) {
  g.save(); g.translate(cx, cy); g.rotate(ang); g.fillStyle = color;
  g.fillRect(-len * 0.5, -len * 0.025, len * 0.75, len * 0.05);        // barrel + body
  g.fillRect(-len * 0.1, -len * 0.045, len * 0.38, len * 0.09);        // receiver
  g.beginPath(); g.moveTo(len * 0.25, -len * 0.04); g.lineTo(len * 0.5, -len * 0.03); g.lineTo(len * 0.5, len * 0.1); g.lineTo(len * 0.27, len * 0.05); g.fill();   // stock
  g.fillRect(len * 0.05, len * 0.03, len * 0.04, len * 0.1);           // grip
  g.restore();
}
function hanger(g, cx, cy, s, color) {
  g.strokeStyle = color; g.lineWidth = s * 0.07; g.lineCap = 'round'; g.lineJoin = 'round';
  g.beginPath(); g.arc(cx, cy - s * 0.42, s * 0.12, Math.PI, Math.PI * 2.4); g.lineTo(cx, cy - s * 0.18); g.lineTo(cx + s * 0.6, cy + s * 0.22); g.lineTo(cx - s * 0.6, cy + s * 0.22); g.closePath(); g.stroke();
}
function wrench(g, cx, cy, s, color) {
  g.save(); g.translate(cx, cy); g.rotate(-0.7); g.fillStyle = color;
  g.fillRect(-s * 0.08, -s * 0.5, s * 0.16, s * 0.85);
  g.beginPath(); g.arc(0, -s * 0.5, s * 0.22, 0, Math.PI * 2); g.fill();
  g.globalCompositeOperation = 'destination-out'; g.fillRect(-s * 0.07, -s * 0.8, s * 0.14, s * 0.32); g.globalCompositeOperation = 'source-over';
  g.restore();
}

function drawAtlas(g) {
  g.clearRect(0, 0, AW, AH);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  const panel = (s, bg, border) => { g.fillStyle = border || bg; g.fillRect(s.px, s.py, s.pw, s.ph); g.fillStyle = bg; rr(g, s.px + 10, s.py + 10, s.pw - 20, s.ph - 20, 18); g.fill(); };
  // 0 HASTANE — white light box, red crescent
  { const s = SIGN.hastane; panel(s, '#fbfbf8', '#c8141e'); crescent(g, s.px + 100, s.py + 128, 70, '#d8121c', '#fbfbf8'); g.fillStyle = '#c8141e'; fitText(g, 'HASTANE', s.px + 320, s.py + 116, 300, 92); g.fillStyle = '#5a5f66'; fitText(g, 'ACİL SERVİS · 7/24', s.px + 320, s.py + 190, 290, 30, 700); }
  // 1 ACİL — red panel
  { const s = SIGN.acil; panel(s, '#d8121c', '#8a0a10'); g.fillStyle = '#fff'; fitText(g, 'ACİL', s.px + 300, s.py + 112, 300, 120); crescent(g, s.px + 90, s.py + 120, 60, '#fff', '#d8121c'); g.font = '700 30px Arial, sans-serif'; g.fillText('Acil Servis Girişi', s.px + 300, s.py + 200); }
  // 2 Boğaz Burger — yellow + red, burger icon
  { const s = SIGN.burger; panel(s, '#ffcc1d', '#d62828'); g.fillStyle = '#d62828'; rr(g, s.px + 26, s.py + 26, 180, 204, 26); g.fill(); burgerIcon(g, s.px + 116, s.py + 136, 120); g.fillStyle = '#b3141c'; fitText(g, 'BOĞAZ', s.px + 360, s.py + 92, 270, 86); fitText(g, 'BURGER', s.px + 360, s.py + 176, 280, 86); }
  // 3 Avcı Silah — dark olive, crossed rifles
  { const s = SIGN.silah; panel(s, '#1f2a1d', '#ff9f1c'); rifle(g, s.px + 110, s.py + 128, 190, 0.75, '#ff9f1c'); rifle(g, s.px + 110, s.py + 128, 190, Math.PI - 0.75, '#ffc56b'); g.fillStyle = '#ffb347'; fitText(g, 'AVCI', s.px + 350, s.py + 92, 270, 92); g.fillStyle = '#f4efe2'; fitText(g, 'SİLAH', s.px + 350, s.py + 178, 270, 80); }
  // 4 Moda Butik — black, magenta + gold, hanger
  { const s = SIGN.butik; panel(s, '#121014', '#ff4fa3'); hanger(g, s.px + 100, s.py + 136, 140, '#ffd27a'); g.fillStyle = '#ff5fae'; fitText(g, 'Moda', s.px + 330, s.py + 94, 290, 104, 800, 'Georgia, "Times New Roman", serif'); g.fillStyle = '#ffd27a'; fitText(g, 'B U T İ K', s.px + 330, s.py + 186, 280, 46, 700); }
  // 5 Gökkuşağı Oto Boya
  { const s = SIGN.boya; panel(s, '#16181d', '#2b2f36'); const cols = ['#ff3b30', '#ff9500', '#ffd60a', '#34c759', '#0a84ff', '#bf5af2']; cols.forEach((c, i) => { g.fillStyle = c; g.fillRect(s.px + 30 + i * 75, s.py + 30, 70, 22); }); g.fillStyle = '#fff'; fitText(g, 'OTO BOYA', s.px + 256, s.py + 126, 440, 96); g.fillStyle = '#ffd60a'; fitText(g, 'Gökkuşağı · Boya + Tamir', s.px + 256, s.py + 204, 430, 32, 700); }
  // 6 Rıza Usta Oto Tamir
  { const s = SIGN.tamir; panel(s, '#f2f0ea', '#1f4e8c'); wrench(g, s.px + 96, s.py + 140, 160, '#1f4e8c'); g.fillStyle = '#1f4e8c'; fitText(g, 'OTO TAMİR', s.px + 320, s.py + 110, 310, 76); g.fillStyle = '#c0392b'; fitText(g, 'Rıza Usta', s.px + 320, s.py + 186, 300, 50, 800); }
  // 7 POLİS — blue
  { const s = SIGN.polis; panel(s, '#123a8c', '#f2f4f8'); g.fillStyle = '#fff'; fitText(g, 'POLİS', s.px + 300, s.py + 110, 330, 120); g.font = '700 32px Arial, sans-serif'; g.fillText('EMNİYET MÜDÜRLÜĞÜ', s.px + 300, s.py + 198); g.strokeStyle = '#ffd23f'; g.lineWidth = 8; g.beginPath(); for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? 26 : 62; g.lineTo(s.px + 82 + Math.cos(a) * r, s.py + 128 + Math.sin(a) * r); } g.closePath(); g.stroke(); }
  // 8 burger menu board
  { const s = SIGN.menu; g.fillStyle = '#17130f'; g.fillRect(s.px, s.py, s.pw, s.ph); g.fillStyle = '#ffcc1d'; g.fillRect(s.px, s.py, s.pw, 44); g.fillStyle = '#b3141c'; g.font = '900 32px Arial, sans-serif'; g.fillText('MENÜ', s.px + 256, s.py + 23);
    g.textAlign = 'left'; const n = FOOD_ITEMS.length;
    FOOD_ITEMS.forEach((it, i) => { const y = s.py + 72 + i * ((s.ph - 84) / Math.max(1, n)); g.fillStyle = '#f4efe2'; g.font = '700 30px Arial, sans-serif'; g.fillText(it.name, s.px + 30, y); g.fillStyle = '#ffcc1d'; g.textAlign = 'right'; g.fillText(`${it.price} ₺`, s.px + s.pw - 26, y); g.textAlign = 'left'; });
    g.textAlign = 'center'; }
  // 9a health poster, 9b gun poster
  { const s = SIGN.poster_saglik; g.fillStyle = '#e7f4f2'; g.fillRect(s.px, s.py, s.pw, s.ph); g.fillStyle = '#1f9e96'; g.fillRect(s.px, s.py, s.pw, 54); g.fillStyle = '#fff'; g.font = '800 28px Arial, sans-serif'; g.fillText('SAĞLIK', s.px + 128, s.py + 28);
    g.fillStyle = '#d8121c'; g.beginPath(); const hx = s.px + 128, hy = s.py + 140; g.moveTo(hx, hy + 50); g.bezierCurveTo(hx - 90, hy - 10, hx - 40, hy - 70, hx, hy - 30); g.bezierCurveTo(hx + 40, hy - 70, hx + 90, hy - 10, hx, hy + 50); g.fill();
    g.fillStyle = '#16323a'; g.font = '700 22px Arial, sans-serif'; g.fillText('Ellerinizi yıkayın', s.px + 128, s.py + 222); }
  { const s = SIGN.poster_silah; g.fillStyle = '#2b2b26'; g.fillRect(s.px, s.py, s.pw, s.ph); g.strokeStyle = '#ffb347'; g.lineWidth = 6; g.strokeRect(s.px + 10, s.py + 10, s.pw - 20, s.ph - 20);
    g.strokeStyle = '#f4efe2'; g.lineWidth = 5; for (let r = 80; r > 10; r -= 24) { g.beginPath(); g.arc(s.px + 128, s.py + 112, r, 0, Math.PI * 2); g.stroke(); } g.fillStyle = '#d62828'; g.beginPath(); g.arc(s.px + 128, s.py + 112, 10, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#ffb347'; g.font = '800 22px Arial, sans-serif'; g.fillText('ATIŞ POLİGONU', s.px + 128, s.py + 222); }
  // 10a fashion poster, 10b mirror
  { const s = SIGN.poster_moda; const gr = g.createLinearGradient(s.px, s.py, s.px + s.pw, s.py + s.ph); gr.addColorStop(0, '#ff6fb0'); gr.addColorStop(1, '#6f4bd8'); g.fillStyle = gr; g.fillRect(s.px, s.py, s.pw, s.ph);
    g.fillStyle = '#fff3'; g.beginPath(); g.ellipse(s.px + 128, s.py + 92, 34, 42, 0, 0, Math.PI * 2); g.fill(); g.beginPath(); g.moveTo(s.px + 70, s.py + 210); g.quadraticCurveTo(s.px + 128, s.py + 110, s.px + 186, s.py + 210); g.fill();
    g.fillStyle = '#fff'; g.font = 'italic 800 34px Georgia, serif'; g.fillText('Yeni Sezon', s.px + 128, s.py + 228); }
  { const s = SIGN.mirror; const gr = g.createLinearGradient(s.px, s.py, s.px + s.pw, s.py + s.ph); gr.addColorStop(0, '#c9d6de'); gr.addColorStop(0.45, '#eef4f7'); gr.addColorStop(0.55, '#aebdc6'); gr.addColorStop(1, '#dde7ec'); g.fillStyle = gr; g.fillRect(s.px, s.py, s.pw, s.ph);
    g.fillStyle = '#ffffff55'; g.beginPath(); g.moveTo(s.px + 40, s.py + s.ph); g.lineTo(s.px + 110, s.py); g.lineTo(s.px + 140, s.py); g.lineTo(s.px + 70, s.py + s.ph); g.fill(); }
  // 11a lit shop window (warm gradient), 11b door glow + white texel + ring
  { const s = SIGN.window; const gr = g.createLinearGradient(0, s.py, 0, s.py + s.ph); gr.addColorStop(0, '#fff6dc'); gr.addColorStop(0.7, '#ffd99a'); gr.addColorStop(1, '#c98a45'); g.fillStyle = gr; g.fillRect(s.px, s.py, s.pw, s.ph); }
  { const s = SIGN.door; const gr = g.createLinearGradient(0, s.py, 0, s.py + s.ph); gr.addColorStop(0, '#fff2c8'); gr.addColorStop(1, '#ffb84a'); g.fillStyle = gr; g.fillRect(s.px, s.py, s.pw, s.ph); g.fillStyle = '#3a3a3a'; g.fillRect(s.px + s.pw / 2 - 3, s.py, 6, s.ph); g.fillRect(s.px + 6, s.py + s.ph * 0.52, s.pw - 12, 5); }
  { const s = SIGN.white; g.fillStyle = '#fff'; g.fillRect(s.px - 12, s.py - 12, s.pw + 24, s.ph + 24); }
  { const s = SIGN.ring; const cx = s.px + 64, cy = s.py + 64; const gr = g.createRadialGradient(cx, cy, 20, cx, cy, 62); gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.62, 'rgba(255,255,255,0.15)'); gr.addColorStop(0.8, 'rgba(255,255,255,1)'); gr.addColorStop(0.92, 'rgba(255,255,255,0.4)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(s.px, s.py, 128, 128); }
}

/** The shared sign atlas (drawn once). lowEnd → half resolution. */
export function getSignAtlas(lowEnd) {
  if (lowEnd ? atlasLow : atlas) return lowEnd ? atlasLow : atlas;
  const k = lowEnd ? 0.5 : 1;
  const cv = document.createElement('canvas');
  cv.width = AW * k; cv.height = AH * k;
  const g = cv.getContext('2d');
  g.scale(k, k);
  drawAtlas(g);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = lowEnd ? 1 : 4;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  if (lowEnd) atlasLow = t; else atlas = t;
  return t;
}

const _c = new THREE.Color();
export class Kit {
  constructor() { this.p = []; this.n = []; this.c = []; this.uv = []; this.i = []; this.ox = 0; this.oy = 0; this.oz = 0; this.cs = 1; this.sn = 0; this.r = 1; this.g = 1; this.b = 1; }
  frame(x, y, z, yaw = 0) { this.ox = x; this.oy = y; this.oz = z; this.cs = Math.cos(yaw); this.sn = Math.sin(yaw); return this; }
  color(hex, k = 1) { _c.setHex(hex).convertSRGBToLinear(); this.r = _c.r * k; this.g = _c.g * k; this.b = _c.b * k; return this; }
  get triangles() { return this.i.length / 3; }
  _v(x, y, z, nx, ny, nz, u, v) {
    const c = this.cs, s = this.sn;
    this.p.push(this.ox + x * c + z * s, this.oy + y, this.oz - x * s + z * c);
    this.n.push(nx * c + nz * s, ny, -nx * s + nz * c);
    this.c.push(this.r, this.g, this.b);
    this.uv.push(u, v);
    return this.p.length / 3 - 1;
  }
  /** Quad from 4 local corners (counter-clockwise seen from the front) with uv rect corners. */
  _q(a, b, c2, d, nx, ny, nz, uv) {
    const t = uv || SIGN.white;
    const i0 = this._v(a[0], a[1], a[2], nx, ny, nz, t.u0, t.v0), i1 = this._v(b[0], b[1], b[2], nx, ny, nz, t.u1, t.v0);
    const i2 = this._v(c2[0], c2[1], c2[2], nx, ny, nz, t.u1, t.v1), i3 = this._v(d[0], d[1], d[2], nx, ny, nz, t.u0, t.v1);
    this.i.push(i0, i1, i2, i0, i2, i3);
  }
  box(x0, x1, y0, y1, z0, z1, uv) {
    this._q([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], 0, 0, 1, uv);      // +z
    this._q([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], 0, 0, -1, uv);     // -z
    this._q([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], 1, 0, 0, uv);      // +x
    this._q([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], -1, 0, 0, uv);     // -x
    this._q([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], 0, 1, 0, uv);      // top
    this._q([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], 0, -1, 0, uv);     // bottom
    return this;
  }
  quad(x0, x1, y0, y1, z, uv, facing = 1) {
    if (facing > 0) this._q([x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z], 0, 0, 1, uv);
    else this._q([x1, y0, z], [x0, y0, z], [x0, y1, z], [x1, y1, z], 0, 0, -1, uv);
    return this;
  }
  quadX(x, z0, z1, y0, y1, uv, facing = 1) {
    if (facing > 0) this._q([x, y0, z1], [x, y0, z0], [x, y1, z0], [x, y1, z1], 1, 0, 0, uv);
    else this._q([x, y0, z0], [x, y0, z1], [x, y1, z1], [x, y1, z0], -1, 0, 0, uv);
    return this;
  }
  floor(x0, x1, z0, z1, y, uv) { this._q([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], 0, 1, 0, uv); return this; }
  ceil(x0, x1, z0, z1, y, uv) { this._q([x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1], 0, -1, 0, uv); return this; }
  cyl(x, z, r, y0, y1, seg = 8) {
    const w = SIGN.white;
    for (let k = 0; k < seg; k++) {
      const a0 = (k / seg) * Math.PI * 2, a1 = ((k + 1) / seg) * Math.PI * 2, am = (a0 + a1) / 2;
      const p0 = [x + Math.sin(a0) * r, z + Math.cos(a0) * r], p1 = [x + Math.sin(a1) * r, z + Math.cos(a1) * r];
      this._q([p0[0], y0, p0[1]], [p1[0], y0, p1[1]], [p1[0], y1, p1[1]], [p0[0], y1, p0[1]], Math.sin(am), 0, Math.cos(am), w);
      const c = this._v(x, y1, z, 0, 1, 0, w.u0, w.v0), a = this._v(p0[0], y1, p0[1], 0, 1, 0, w.u0, w.v0), b = this._v(p1[0], y1, p1[1], 0, 1, 0, w.u0, w.v0);
      this.i.push(c, a, b);
      const c2 = this._v(x, y0, z, 0, -1, 0, w.u0, w.v0), a2 = this._v(p0[0], y0, p0[1], 0, -1, 0, w.u0, w.v0), b2 = this._v(p1[0], y0, p1[1], 0, -1, 0, w.u0, w.v0);
      this.i.push(c2, b2, a2);
    }
    return this;
  }
  cone(x, z, r, y0, y1, seg = 8) {
    const w = SIGN.white, up = y1 > y0 ? 1 : -1;
    for (let k = 0; k < seg; k++) {
      const a0 = (k / seg) * Math.PI * 2, a1 = ((k + 1) / seg) * Math.PI * 2, am = (a0 + a1) / 2;
      const t = this._v(x, y1, z, Math.sin(am) * 0.7, 0.7 * up, Math.cos(am) * 0.7, w.u0, w.v0);
      const a = this._v(x + Math.sin(a0) * r, y0, z + Math.cos(a0) * r, Math.sin(a0) * 0.7, 0.7 * up, Math.cos(a0) * 0.7, w.u0, w.v0);
      const b = this._v(x + Math.sin(a1) * r, y0, z + Math.cos(a1) * r, Math.sin(a1) * 0.7, 0.7 * up, Math.cos(a1) * 0.7, w.u0, w.v0);
      if (up > 0) this.i.push(a, b, t); else this.i.push(b, a, t);
      const c = this._v(x, y0, z, 0, -up, 0, w.u0, w.v0);
      if (up > 0) this.i.push(c, b, a); else this.i.push(c, a, b);
    }
    return this;
  }
  build() {
    if (!this.i.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.p.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(this.i, 1) : new THREE.Uint16BufferAttribute(this.i, 1));
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
}
