// Street dressing for gameplay/property.js + modShop.js: one shared canvas atlas (1024 × 512, 4 × 4 slots of 256 × 128)
// and Kit-built merged geometry (world/buildingSigns.js Kit, explicit uv rects into THIS atlas).
//   getSiteAtlas() → CanvasTexture          slot 0 white, 1 "HIZLI BOYA", 2 "KAPORTA USTASI", 3 roll-down door,
//                                          4.. property boards ("SATILIK" + name + price), registered with boardSlot()
//   boardSlot(id, { title, price, kind }) → slot index (drawn once into the atlas)
//   buildBooth(kit, site, kind)            drive-in portal over a bay: two posts, top beam, sign both faces, stripes
//   buildBoard(kit, x, z, yaw, slot)       "SATILIK" board on a post (faces local −z → the road)
//   buildDoor(kit, width, height)          roll-down door panel (local frame: spans x ±w/2, y 0..h)
//   siteMaterial()                         shared unlit MeshBasicMaterial (vertex colours × atlas, fog)
// Everything is unlit on purpose: signs read as lit boxes at night and cost one draw call per merged batch.
import * as THREE from 'three';

const AW = 1024, AH = 512, SW = 256, SH = 128;
const rect = (i) => { const c = i % 4, r = (i / 4) | 0; return { u0: (c * SW + 2) / AW, u1: ((c + 1) * SW - 2) / AW, v0: 1 - ((r + 1) * SH - 2) / AH, v1: 1 - (r * SH + 2) / AH, px: c * SW, py: r * SH }; };
export const SLOT = { white: 0, spray: 1, tuning: 2, door: 3 };
let canvas = null, ctx = null, tex = null, nextSlot = 4;
const boards = new Map();
const WHITE_UV = (() => { const r = rect(0); const u = (r.u0 + r.u1) / 2, v = (r.v0 + r.v1) / 2; return { u0: u, u1: u, v0: v, v1: v }; })();
export const uvOf = (slot) => (slot === SLOT.white ? WHITE_UV : rect(slot));

function fit(g, text, x, y, maxW, size, weight = 800) {
  let s = size;
  g.font = `${weight} ${s}px 'Barlow Condensed', 'Arial Narrow', system-ui, sans-serif`;
  while (s > 10 && g.measureText(text).width > maxW) { s -= 2; g.font = `${weight} ${s}px 'Barlow Condensed', 'Arial Narrow', system-ui, sans-serif`; }
  g.fillText(text, x, y);
}
function ensure() {
  if (canvas) return;
  canvas = document.createElement('canvas'); canvas.width = AW; canvas.height = AH;
  ctx = canvas.getContext('2d');
  const g = ctx;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, SW, SH);
  { // HIZLI BOYA: dark panel, rainbow band, spray can
    const r = rect(SLOT.spray), x = r.px, y = r.py;
    g.fillStyle = '#121419'; g.fillRect(x, y, SW, SH);
    ['#ff3b30', '#ff9500', '#ffd60a', '#34c759', '#0a84ff', '#bf5af2'].forEach((c, i) => { g.fillStyle = c; g.fillRect(x + 8 + i * 40, y + 8, 38, 12); });
    g.fillStyle = '#ffffff'; fit(g, 'HIZLI BOYA', x + 128, y + 62, 230, 54);
    g.fillStyle = '#ffd60a'; fit(g, 'BOYA · TAMİR · 100 ₺', x + 128, y + 104, 220, 22, 700);
  }
  { // KAPORTA USTASI: brass on black, checker band
    const r = rect(SLOT.tuning), x = r.px, y = r.py;
    g.fillStyle = '#0d0f13'; g.fillRect(x, y, SW, SH);
    for (let i = 0; i < 16; i++) for (let j = 0; j < 2; j++) { g.fillStyle = (i + j) % 2 ? '#e2a640' : '#0d0f13'; g.fillRect(x + i * 16, y + 4 + j * 8, 16, 8); }
    g.fillStyle = '#e2a640'; fit(g, 'KAPORTA USTASI', x + 128, y + 60, 236, 46);
    g.fillStyle = '#ece5d8'; fit(g, 'LODOS TUNING · BOYA · JANT · NİTRO', x + 128, y + 102, 236, 18, 700);
  }
  { // roll-down door: corrugated steel
    const r = rect(SLOT.door), x = r.px, y = r.py;
    g.fillStyle = '#9aa0a6'; g.fillRect(x, y, SW, SH);
    for (let i = 0; i < SH; i += 8) { g.fillStyle = '#7d838a'; g.fillRect(x, y + i, SW, 3); g.fillStyle = '#b9bec4'; g.fillRect(x, y + i + 3, SW, 1); }
    g.fillStyle = '#d6b23a'; g.fillRect(x, y + SH - 14, SW, 6);
  }
  tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 2;
}
export function getSiteAtlas() { ensure(); return tex; }

/** Draw (once) the "SATILIK" board for a property; returns its slot (16 slots, 12 boards max). */
export function boardSlot(id, o) {
  ensure();
  if (boards.has(id)) return boards.get(id);
  if (nextSlot >= 16) return SLOT.white;
  const slot = nextSlot++;
  boards.set(id, slot);
  const r = rect(slot), x = r.px, y = r.py, g = ctx;
  g.fillStyle = '#f4efe2'; g.fillRect(x, y, SW, SH);
  g.fillStyle = o.kind === 'business' ? '#1f4e8c' : '#c0392b'; g.fillRect(x, y, SW, 44);
  g.fillStyle = '#ffffff'; fit(g, o.kind === 'business' ? 'SATILIK İŞLETME' : 'SATILIK', x + 128, y + 24, 236, 34);
  g.fillStyle = '#1b1c20'; fit(g, o.title, x + 128, y + 66, 236, 26, 700);
  g.fillStyle = '#1f7a3a'; fit(g, o.price, x + 128, y + 102, 236, 34);
  if (tex) tex.needsUpdate = true;
  return slot;
}

/** Drive-in portal: origin = bay centre, local +z = the bay's facing (yaw); the portal stands at the entry (−z). */
export function buildBooth(kit, site, kind) {
  const w = 1.42, h = 3.15, z = -2.75, yaw = site.yaw;
  kit.frame(site.x, site.y || 0, site.z, yaw);
  const W = uvOf(SLOT.white), S = uvOf(kind === 'spray' ? SLOT.spray : SLOT.tuning);
  const post = kind === 'spray' ? 0x2b2f36 : 0x15171b, accent = kind === 'spray' ? 0x0a84ff : 0xe2a640;
  kit.color(post);
  kit.box(-w - 0.12, -w + 0.12, 0, h, z - 0.12, z + 0.12, W).box(w - 0.12, w + 0.12, 0, h, z - 0.12, z + 0.12, W);
  kit.box(-w - 0.2, w + 0.2, h - 0.05, h + 0.55, z - 0.16, z + 0.16, W);
  kit.color(accent, 1.1);
  kit.box(-w - 0.13, -w + 0.13, 0.9, 1.05, z - 0.13, z + 0.13, W).box(w - 0.13, w + 0.13, 0.9, 1.05, z - 0.13, z + 0.13, W);
  kit.box(-w - 0.21, w + 0.21, h - 0.08, h - 0.02, z - 0.17, z + 0.17, W);
  kit.color(0xffffff, 1.15);
  kit.quad(-w + 0.05, w - 0.05, h + 0.02, h + 0.53, z - 0.17, S, -1);
  kit.quad(-w + 0.05, w - 0.05, h + 0.02, h + 0.53, z + 0.17, S, 1);
  // painted bay outline on the ground (a thin glowing frame)
  kit.color(accent, 0.9);
  const gx = 1.32, gz = 2.7, t = 0.08, gy = 0.025;
  kit.floor(-gx, gx, gz - t, gz, gy, W).floor(-gx, gx, -gz, -gz + t, gy, W).floor(-gx, -gx + t, -gz, gz, gy, W).floor(gx - t, gx, -gz, gz, gy, W);
  kit.frame(0, 0, 0, 0);
}
/** For-sale board on a post; local −z faces the road. */
export function buildBoard(kit, x, y, z, yaw, slot) {
  kit.frame(x, y, z, yaw);
  const W = uvOf(SLOT.white), S = uvOf(slot);
  kit.color(0x3a3328).box(-0.05, 0.05, 0, 1.55, -0.05, 0.05, W);
  kit.color(0x2a2b2e).box(-0.66, 0.66, 1.5, 2.2, -0.03, 0.03, W);
  kit.color(0xffffff).quad(-0.62, 0.62, 1.54, 2.16, -0.035, S, -1).quad(-0.62, 0.62, 1.54, 2.16, 0.035, S, 1);
  kit.frame(0, 0, 0, 0);
}
export function buildDoor(kit, w, h) {
  const D = uvOf(SLOT.door);
  kit.frame(0, 0, 0, 0);
  kit.color(0xffffff).quad(-w / 2, w / 2, 0, h, 0, D, -1).quad(-w / 2, w / 2, 0, h, 0.01, D, 1);
}
let mat = null;
export function siteMaterial() {
  if (!mat) { mat = new THREE.MeshBasicMaterial({ vertexColors: true, map: getSiteAtlas() }); mat.name = 'site-signs'; }
  return mat;
}
