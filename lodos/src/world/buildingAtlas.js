// Building facade atlas: every tile is one layer of a single RGBA texture array (hardware repeat per layer, clean mips,
// no atlas bleeding). RGB = albedo (sRGB); A = glass / emissive mask (windows light up at night, signs glow).
// Facade tiles are ONE BAY × ONE FLOOR and are repeated in the shader, so windows always align with floor counts.
// Light neutral pixels take the per-building vertex tint; dark or saturated pixels (shutters, frames, glass) keep their colour.
//
// Wave 3 (Istanbul): tiles may be FAMILIES of n variant layers (the shader picks one per facade cell); alpha is a material
// class (1 / 0.9 glass, 0.6 fabric / interior, 0.3 shutter, 0 wall — see buildings.js). Families: apartment windows
// (APT_W / APT_D / APT_L / APT_S / APT_R / STAIR / APT_E), ground-floor shops (SHOP, incl. rolled kepenk shutters),
// balcony fronts (BAL), Pera masonry (MAS_W / MAS_G / BRK_W / CORNICE), Ottoman timber (WOOD_W / WOOD_G / CUMBA / CLAP),
// gecekondu (GEC_W), party walls (FIRE), roof clutter (TANK / ACU / DISH), industry (FACT / SAW / WS …), offices, curtain
// walls, hotels, villas, civic. Variety pass: CERAMIC (facade panels), MOSAIC (tile bands), HOARD (site hoarding with
// Turkish boards), NET (scaffold netting), LATTICE (crane steel), SKEL (concrete skeleton, far shells). Sign strips carry original Turkish shop names (bakkal, eczane, kuaför, emlak, büfe …).
// API: TILES.<NAME> = { layer, bw, n }   bw = nominal bay width (facade tiles) or tile size in metres (surface tiles),
//      n = family size (layers layer … layer + n − 1)
//      SIGNS.shop[i] | .work[i] | .roof[i] | .poi[name] = { layer, v0, v1, aspect }   (u spans 0..1)
//      LAYER_COUNT, createFacadeTexture(size = 256, photo = false) → THREE.DataArrayTexture
//        photo = true paints flat wall areas (no procedural grain / ribs): the photographic surface arrays supply the material.
//      SLOTS / SLOT_SIZE: photographic surface slots (game.assets texture slots) and their real-world tile size in metres;
//        SLOT_FALLBACK[slot] = older generic slot used when a facade set is missing from the asset manifest
//      createSurfaceArrays(sets, size) → { albedo (rgb sRGB, a = roughness), normal } texture arrays, exposure-normalised
//        so a per-building tint multiplies a ~white material (brick / clay tiles keep their own colour).
import * as THREE from 'three';

export const TILES = {};
export const SIGNS = { shop: [], work: [], roof: [], poi: {} };
const PAINTERS = [];
/** n > 1: a family of n variant layers (consecutive); the shader picks one per facade cell (hashed). */
const def = (name, bw, paint, n = 1) => { TILES[name] = { layer: PAINTERS.length, bw, n }; for (let k = 0; k < n; k++) PAINTERS.push((P) => paint(P, k)); };

const SHOP_NAMES = [
  ['BAKKAL YILDIZ', '#b3261e', '#fff4d6'], ['KIYI KAHVESİ', '#3b2a1e', '#f2c14e'], ['LODOS FIRINI', '#f3e3bf', '#7a2e12'], ['ŞİFA ECZANESİ', '#ffffff', '#c8102e'],
  ['BERBER CEMAL', '#1d3557', '#f1faee'], ['BALIKÇI NURİ', '#0f5c7a', '#e8f6ff'], ['TERZİ HATİCE', '#5b2a52', '#f7d9ee'], ['SİMİT SARAYI', '#c9861a', '#fff8e1'],
  ['MARTI ÇAY EVİ', '#20603d', '#f4f1de'], ['İMBAT MEYHANESİ', '#12263a', '#f4d35e'], ['MARTI KİTABEVİ', '#f4f1de', '#264653'], ['ZEYTİN LOKANTASI', '#3d5a2a', '#f6f0d8'],
  ['BEREKET MANAV', '#2f7d32', '#fffde7'], ['ALTIN KUYUMCU', '#141414', '#e9c46a'], ['İNCİ PASTANESİ', '#f7c6d0', '#6d213c'], ['GÜL TUHAFİYE', '#8e2f5c', '#ffe9f3'],
  ['KASAP EMİN', '#8b1e1e', '#ffffff'], ['PAPATYA ÇİÇEKÇİLİK', '#fff7d1', '#3a7d44'], ['DEMİR NALBUR', '#e07a1f', '#1b1b1b'], ['EGE DONDURMA', '#bfe9f5', '#b03a6b'],
  ['TEKEL BÜFE', '#f2d024', '#1a1a1a'], ['NAKIŞ HALI', '#7a1f2b', '#f0d9a8'], ['ZAMAN SAATÇİ', '#22333b', '#eae0d5'], ['ANI FOTOĞRAF', '#0b0b0b', '#ff5d73'],
  ['KUAFÖR SEVİM', '#2b2d42', '#f8c8dc'], ['GÜVEN EMLAK', '#0d3b66', '#faf0ca'], ['ÖZ BÜFE', '#e63946', '#ffffff'], ['DERYA ECZANESİ', '#ffffff', '#c1121f'],
  ['ŞAFAK KIRTASİYE', '#3a86ff', '#ffffff'], ['KARDEŞLER DÖNER', '#7f1d1d', '#ffd166'], ['NUR OPTİK', '#14213d', '#e5e5e5'], ['AYDIN ELEKTRİK', '#ffbe0b', '#1b1b1b'],
  ['UMUT BAKKALİYE', '#2d6a4f', '#fefae0'], ['KUAFÖR ERKAN', '#111111', '#4cc9f0'], ['YENİ EMLAK', '#8d0801', '#ffffff'], ['LEZZET PİDE SALONU', '#9c6644', '#fff3e0'],
];
const WORK_NAMES = [
  ['OTO TAMİR', '#f2d024', '#16181c'], ['LASTİKÇİ', '#16181c', '#f2d024'], ['KAPORTA · BOYA', '#c8102e', '#ffffff'], ['TORNA ATÖLYESİ', '#1d3557', '#ffffff'],
  ['OTO ELEKTRİK', '#ffffff', '#1557b0'], ['POYRAZ NAKLİYAT', '#0f5132', '#ffffff'], ['HIRDAVAT', '#e07a1f', '#ffffff'], ['YEDEK PARÇA', '#ffffff', '#c8102e'],
];
const ROOF_NAMES = [
  ['EGEBANK', '#0c2a52', '#ffffff'], ['LODOS HOLDİNG', '#101214', '#ffb703'], ['KÖRFEZ SİGORTA', '#7a0f1c', '#ffffff'], ['MAVİ TELEKOM', '#0a1a2f', '#4cc9f0'],
  ['OTEL KORDON', '#101214', '#ff6b6b'], ['İMBAT PALAS', '#1a1423', '#ffd166'], ['OTEL YAKAMOZ', '#06202a', '#8ef6e4'], ['POYRAZ ENERJİ', '#13212b', '#9ef01a'],
];
/** POI signs: [lines], background, text colour, optional accent painter key. */
const POI_SIGNS = {
  hospital: [['LODOS DEVLET', 'HASTANESİ'], '#f6f8fa', '#c8102e', 'hospital'],
  police_station: [['EMNİYET', 'MÜDÜRLÜĞÜ'], '#0b2a6b', '#ffffff', 'police'],
  garage: [['RIZA USTA', 'OTO TAMİR'], '#f2d024', '#15171a', 'garage'],
  respray: [['GÖKKUŞAĞI', 'OTO BOYA'], '#17191d', '#ffffff', 'rainbow'],
  warehouse_13: [['DEPO 13'], '#e9e2d0', '#1c1c1c', 'stencil'],
  marina_workshop: [['SELİN', 'TEKNE ATÖLYESİ'], '#f4f1de', '#0f4c75', 'wave'],
  beach_club: [['MAVİ PLAJ', 'KULÜBÜ'], '#062a3a', '#5ef0ff', 'neon'],
  gun_shop: [['NİŞAN', 'AV BAYİİ'], '#1f2a1c', '#e8d9a8', 'target'],
};
const EMERGENCY = ['ACİL', '#c8102e', '#ffffff'];

// ---------------------------------------------------------------- painter
function makePainter(S, photo) {
  const mk = () => { const c = document.createElement('canvas'); c.width = c.height = S; return c; };
  const cv = mk(), mv = mk(), nz = mk(), bl = mk();
  const ctx = cv.getContext('2d', { willReadFrequently: true }), mctx = mv.getContext('2d', { willReadFrequently: true });
  // deterministic grain
  let s = 1234567;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  { const nctx = nz.getContext('2d'), id = nctx.createImageData(S, S), d = id.data;
    for (let i = 0; i < S * S; i++) { const v = 150 + rnd() * 105; d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v; d[i * 4 + 3] = 255; }
    nctx.putImageData(id, 0, 0);
    const small = document.createElement('canvas'); small.width = small.height = 12;
    const sc = small.getContext('2d'), sd = sc.createImageData(12, 12);
    for (let i = 0; i < 144; i++) { const v = 150 + rnd() * 105; sd.data[i * 4] = sd.data[i * 4 + 1] = sd.data[i * 4 + 2] = v; sd.data[i * 4 + 3] = 255; }
    sc.putImageData(sd, 0, 0);
    const bctx = bl.getContext('2d'); bctx.imageSmoothingEnabled = true; bctx.imageSmoothingQuality = 'high'; bctx.drawImage(small, 0, 0, S, S); }
  const grey = (m) => { const v = Math.round(m * 255); return `rgb(${v},${v},${v})`; };
  const P = {
    S, rnd, cv, mv, ctx, mctx, photo,
    /** Filled rect. mask: 0..1 written to the glass/emissive channel; rgba() colours leave the mask alone. */
    r(x, y, w, h, col, mask = 0) {
      ctx.fillStyle = col; ctx.fillRect(x * S, y * S, w * S, h * S);
      if (col.charCodeAt(3) !== 97) { mctx.fillStyle = grey(mask); mctx.fillRect(x * S, y * S, w * S, h * S); }
    },
    /** Gradient rect (vertical unless horiz). */
    g(x, y, w, h, c0, c1, mask = 0, horiz = false) {
      const gr = horiz ? ctx.createLinearGradient(x * S, 0, (x + w) * S, 0) : ctx.createLinearGradient(0, y * S, 0, (y + h) * S);
      gr.addColorStop(0, c0); gr.addColorStop(1, c1);
      ctx.fillStyle = gr; ctx.fillRect(x * S, y * S, w * S, h * S);
      if (c0.charCodeAt(3) !== 97) { mctx.fillStyle = grey(mask); mctx.fillRect(x * S, y * S, w * S, h * S); }
    },
    poly(pts, col, mask = 0) {
      for (const c of [ctx, mctx]) {
        c.fillStyle = c === ctx ? col : grey(mask);
        c.beginPath(); c.moveTo(pts[0] * S, pts[1] * S);
        for (let i = 2; i < pts.length; i += 2) c.lineTo(pts[i] * S, pts[i + 1] * S);
        c.closePath(); c.fill();
      }
    },
    /** Rect with a round arch on top. */
    arch(x, y, w, h, col, mask = 0) {
      for (const c of [ctx, mctx]) {
        c.fillStyle = c === ctx ? col : grey(mask);
        c.beginPath(); c.moveTo(x * S, (y + h) * S); c.lineTo(x * S, (y + w / 2) * S);
        c.arc((x + w / 2) * S, (y + w / 2) * S, (w / 2) * S, Math.PI, 0); c.lineTo((x + w) * S, (y + h) * S); c.closePath(); c.fill();
      }
    },
    disc(x, y, r, col, mask = 0) {
      for (const c of [ctx, mctx]) { c.fillStyle = c === ctx ? col : grey(mask); c.beginPath(); c.arc(x * S, y * S, r * S, 0, 6.2832); c.fill(); }
    },
    clear(col, mask = 0) { P.r(0, 0, 1, 1, col, mask); },
    /** Multiply grain (fine) and blotches (coarse) over the albedo. */
    grain(fine = 0.25, coarse = 0.2) {
      if (photo) return;                               // photographic surfaces supply the material texture
      ctx.save(); ctx.globalCompositeOperation = 'multiply';
      ctx.globalAlpha = fine; ctx.drawImage(nz, 0, 0);
      ctx.globalAlpha = coarse; ctx.drawImage(bl, 0, 0);
      ctx.restore();
    },
    /** Text fitted into a box (centre cx, cy; max width w, cap height h). */
    text(str, cx, cy, w, h, col, mask = 0, weight = '800') {
      for (const c of [ctx, mctx]) {
        c.save();
        c.font = `${weight} ${Math.round(h * S)}px "Arial Narrow","Liberation Sans Narrow","DejaVu Sans Condensed",Arial,sans-serif`;
        c.textAlign = 'center'; c.textBaseline = 'middle';
        const tw = c.measureText(str).width, k = Math.min(1, (w * S) / Math.max(1, tw));
        c.translate(cx * S, cy * S); c.scale(k, 1);
        c.fillStyle = c === ctx ? col : grey(mask); c.fillText(str, 0, h * S * 0.04);
        c.restore();
      }
    },
  };
  return P;
}

// ---------------------------------------------------------------- shared motifs
const PLASTER = '#ece7dc', TRIM = '#f6f3ec', SHADOW = 'rgba(20,16,10,0.28)', SOFT = 'rgba(20,16,10,0.12)';
function wall(P, base = PLASTER, fine = 0.22, coarse = 0.16) { P.clear(base); P.grain(fine, coarse); }
function floorLine(P, col = '#ddd6c8') { P.r(0, 0.962, 1, 0.026, col); P.r(0, 0.988, 1, 0.012, SHADOW); P.r(0, 0, 1, 0.012, SOFT); }
function win(P, x, y, w, h, o = {}) {
  const f = o.fw ?? 0.016;
  P.r(x - f, y - f, w + 2 * f, h + 2 * f, o.frame || TRIM);
  P.g(x, y, w, h, o.g0 || '#41586b', o.g1 || '#1c2731', 0.9);
  if (o.curtain) { P.r(x, y, w * 0.26, h, o.curtain, 0.6); P.r(x + w * 0.74, y, w * 0.26, h, o.curtain, 0.6); }
  if (o.blind) P.g(x, y, w, h * o.blind, '#e4decd', '#bdb6a4', 0.6);
  P.g(x, y, w, 0.03, 'rgba(0,0,0,0.4)', 'rgba(0,0,0,0)');
  const mc = o.mull || o.frame || TRIM;
  for (let i = 1; i <= (o.mv || 0); i++) P.r(x + (w * i) / (o.mv + 1) - f * 0.4, y, f * 0.8, h, mc);
  for (let i = 1; i <= (o.mh || 0); i++) P.r(x, y + (h * i) / (o.mh + 1) - f * 0.4, w, f * 0.8, mc);
  if (o.sill !== false) { P.r(x - 0.035, y + h + f, w + 0.07, 0.024, o.sillCol || '#d8d1c2'); P.r(x - 0.035, y + h + f + 0.024, w + 0.07, 0.014, SHADOW); }
}
function shutter(P, x, y, w, h, col, dark) {
  P.r(x, y, w, h, col);
  for (let yy = y + 0.014; yy < y + h - 0.016; yy += 0.026) P.r(x + 0.01, yy, w - 0.02, 0.009, dark);
  P.r(x, y, 0.007, h, dark); P.r(x + w - 0.007, y, 0.007, h, dark);
}
function door(P, x, y, w, h, col, dark, o = {}) {
  P.r(x - 0.02, y - 0.02, w + 0.04, h + 0.02, o.frame || '#cfc6b4');
  P.r(x, y, w, h, col);
  const n = o.leaves || 2, lw = w / n;
  for (let i = 0; i < n; i++) {
    P.r(x + i * lw, y, 0.006, h, dark);
    P.r(x + i * lw + lw * 0.16, y + h * 0.08, lw * 0.68, h * 0.34, dark);
    P.r(x + i * lw + lw * 0.16, y + h * 0.52, lw * 0.68, h * 0.38, dark);
    P.r(x + i * lw + lw * 0.2, y + h * 0.1, lw * 0.6, h * 0.3, o.glass ? '#2c3d4a' : col, o.glass ? 0.9 : 0);
  }
  P.disc(x + w / 2 + 0.02, y + h * 0.55, 0.008, '#c9a23a');
}
/** Sign board helper: background + fitted text lines, glow mask on the letters. */
function signRow(P, y, h, lines, bg, fg, accent) {
  P.r(0, y, 1, h, '#101114');
  const m = 0.012, bx = m, by = y + m, bw = 1 - 2 * m, bh = h - 2 * m;
  P.r(bx, by, bw, bh, bg, 0.22);
  P.r(bx, by, bw, 0.008, fg, 0.6); P.r(bx, by + bh - 0.008, bw, 0.008, fg, 0.6);
  let tx = 0.5, tw = 0.9;
  if (accent) { tx = 0.5 + bh * 0.42; tw = 0.92 - bh * 0.95; accentArt(P, accent, bx + 0.02, by + bh * 0.12, bh * 0.76, fg, bg); }
  const lh = (bh * 0.84) / lines.length;
  lines.forEach((ln, i) => P.text(ln, tx, by + bh * 0.08 + lh * (i + 0.5), tw, lh * 0.82, fg, 1));
}
function accentArt(P, kind, x, y, s, fg, bg) {
  const cx = x + s / 2, cy = y + s / 2;
  if (kind === 'hospital') { P.r(x, y, s, s, '#1557b0', 0.5); P.text('H', cx, cy, s * 0.8, s * 0.8, '#ffffff', 1); }
  else if (kind === 'police') { P.disc(cx, cy, s * 0.5, '#f2c14e', 0.8); P.disc(cx, cy, s * 0.4, '#0b2a6b', 0.3); P.poly([cx, cy - s * 0.3, cx + s * 0.26, cy - s * 0.12, cx + s * 0.2, cy + s * 0.22, cx, cy + s * 0.34, cx - s * 0.2, cy + s * 0.22, cx - s * 0.26, cy - s * 0.12], '#ffffff', 1); }
  else if (kind === 'garage') { P.disc(cx, cy, s * 0.48, '#15171a', 0.2); P.disc(cx, cy, s * 0.3, '#f2d024', 0.8); P.disc(cx, cy, s * 0.14, '#15171a', 0.2); for (let i = 0; i < 8; i++) { const a = i * 0.785; P.disc(cx + Math.cos(a) * s * 0.42, cy + Math.sin(a) * s * 0.42, s * 0.09, '#15171a', 0.2); } }
  else if (kind === 'rainbow') { ['#ff3b30', '#ff9500', '#ffd60a', '#34c759', '#0a84ff', '#bf5af2'].forEach((c, i) => P.r(x, y + (s * i) / 6, s, s / 6 + 0.002, c, 1)); }
  else if (kind === 'stencil') { P.r(x, y, s, s, '#c8102e', 0.4); P.text('13', cx, cy, s * 0.8, s * 0.7, '#ffffff', 1); }
  else if (kind === 'wave') { P.disc(cx, cy, s * 0.5, '#0f4c75', 0.4); P.poly([cx - s * 0.3, cy + s * 0.12, cx + s * 0.32, cy + s * 0.12, cx + s * 0.2, cy + s * 0.3, cx - s * 0.2, cy + s * 0.3], '#ffffff', 1); P.poly([cx, cy - s * 0.36, cx, cy + s * 0.06, cx + s * 0.26, cy + s * 0.06], '#ffffff', 1); }
  else if (kind === 'neon') { P.disc(cx, cy, s * 0.46, '#ff9f1c', 1); P.r(x, cy + s * 0.08, s, s * 0.5, bg, 0.22); for (let i = 0; i < 3; i++) P.r(x + s * 0.08, cy + s * (0.14 + i * 0.13), s * 0.84, s * 0.05, fg, 1); }
  else if (kind === 'target') { P.disc(cx, cy, s * 0.48, fg, 0.9); P.disc(cx, cy, s * 0.38, bg, 0.2); P.disc(cx, cy, s * 0.24, fg, 0.9); P.disc(cx, cy, s * 0.12, '#c8102e', 1); P.r(cx - 0.004, y, 0.008, s, fg, 0.9); P.r(x, cy - 0.004, s, 0.008, fg, 0.9); }
}

// ---------------------------------------------------------------- alpha classes of facade tiles (see buildings.js)
// 1.0 glass that may carry a rolling shutter (residential) · 0.9 plain glass · 0.6 fabric / interior (curtains, tulle,
// blinds, shop goods: tinted per window by day, glowing through at night) · 0.3 shutter (closed, faint light slits) · 0 wall.
const GL = 1, GP = 0.9, FAB = 0.6, SHUT = 0.3;
const GLASS0 = '#56656f', GLASS1 = '#1d252c';
const FRAMES = { pvc: '#eeeee8', alu: '#4d3a2c', wood: '#e3d9c2', grey: '#8e9192', green: '#33503f', oxide: '#6b2f24' };

// ---------------------------------------------------------------- surface tiles
def('BLANK', 4, (P) => { P.clear('#ffffff', 0); });
def('PLASTER', 4, (P) => { wall(P, PLASTER, 0.24, 0.22); });
def('ROOFTILE', 3, (P) => {
  P.clear('#e6ded5');
  const rows = 9, cols = 11;
  for (let r = 0; r < rows; r++) {
    P.g(0, r / rows, 1, 1 / rows, '#fbf6ef', '#aaa096');
    for (let c = 0; c <= cols; c++) {
      const x = (c + (r & 1) * 0.5) / cols;
      P.r(x - 0.006, r / rows, 0.012, 1 / rows, 'rgba(30,18,10,0.3)');
      if (P.rnd() < 0.3) P.r(x, r / rows, 1 / cols, 1 / rows, `rgba(${P.rnd() < 0.5 ? '255,250,240' : '40,25,15'},${0.1 + P.rnd() * 0.14})`);
    }
    P.r(0, (r + 1) / rows - 0.012, 1, 0.012, 'rgba(20,12,6,0.38)');
  }
  P.grain(0.2, 0.25);
});
def('CORR', 3, (P) => {
  const n = 14;
  for (let i = 0; i < n; i++) { P.g(i / n, 0, 0.5 / n, 1, '#b9bdc0', '#f1f3f4', 0, true); P.g((i + 0.5) / n, 0, 0.5 / n, 1, '#f1f3f4', '#a9adb0', 0, true); }
  P.r(0, 0.495, 1, 0.01, 'rgba(0,0,0,0.25)'); P.r(0, 0.99, 1, 0.01, 'rgba(0,0,0,0.3)');
  for (let i = 0; i < 9; i++) { const x = P.rnd(), y = P.rnd() < 0.5 ? 0 : 0.5; P.g(x, y, 0.012 + P.rnd() * 0.02, 0.12 + P.rnd() * 0.3, 'rgba(120,62,28,0.42)', 'rgba(120,62,28,0)'); }
  P.grain(0.2, 0.3);
});
def('CONCRETE', 4, (P) => {
  wall(P, '#d3d0c9', 0.4, 0.35);
  P.r(0, 0, 1, 0.006, SOFT); P.r(0, 0.5, 1, 0.006, SOFT); P.r(0, 0, 0.006, 1, SOFT); P.r(0.5, 0, 0.006, 1, SOFT);
});
def('STONE', 3, (P) => stoneWall(P, 6));
function stoneWall(P, rows, base = '#e7e0d0') {
  P.clear(base); if (!P.photo) P.grain(0.3, 0.3);
  for (let r = 0; r < rows; r++) {
    P.r(0, r / rows, 1, 0.012, 'rgba(60,50,35,0.4)'); P.r(0, r / rows + 0.012, 1, 0.008, 'rgba(255,255,255,0.3)');
    for (let c = 0; c < 3; c++) { const x = (c + (r & 1) * 0.5) / 3; P.r(x, r / rows, 0.008, 1 / rows, 'rgba(60,50,35,0.35)'); if (P.rnd() < 0.4) P.r(x, r / rows, 1 / 3, 1 / rows, `rgba(90,70,40,${0.04 + P.rnd() * 0.07})`); }
  }
}
def('WHITE', 1, (P) => { P.clear('#ffffff', 1); });
def('DARK', 2, (P) => { wall(P, '#2a2d32', 0.3, 0.2); });
def('AWNING', 1, (P) => {
  const pairs = [['#a8322a', '#efe4cc'], ['#1f4e79', '#efe4cc'], ['#2f6b3a', '#efe4cc'], ['#7a2f2a', '#c98a2b']];
  pairs.forEach(([a, b], k) => { for (let i = 0; i < 8; i++) P.r(i / 8, k / 4, 1 / 8, 0.25, i & 1 ? b : a); P.g(0, k / 4, 1, 0.25, 'rgba(0,0,0,0)', 'rgba(0,0,0,0.25)'); P.r(0, k / 4 + 0.2, 1, 0.05, 'rgba(255,255,255,0.18)'); });
  P.grain(0.15, 0.1);
});
def('SOLAR', 2, (P) => {
  P.clear('#c9ccd0'); P.g(0.03, 0.03, 0.94, 0.94, '#1d3a66', '#0e1d38');
  for (let i = 1; i < 6; i++) { P.r(i / 6 - 0.004, 0.03, 0.008, 0.94, '#5d7392'); P.r(0.03, i / 6 - 0.004, 0.94, 0.008, '#5d7392'); }
});
def('GLASSRAIL', 2, (P) => {
  P.g(0, 0, 1, 1, '#a9c4cf', '#86a5b3', GP); P.r(0, 0, 1, 0.07, '#d9dde0'); P.r(0, 0.94, 1, 0.06, '#c9cdd0');
  P.r(0, 0, 0.02, 1, '#d9dde0'); P.r(0.5, 0, 0.02, 1, '#d9dde0');
});
def('MECH', 3, (P) => {
  wall(P, '#b9bcbe', 0.25, 0.2);
  for (let y = 0.06; y < 0.94; y += 0.05) { P.g(0.04, y, 0.92, 0.034, '#8b9094', '#4a4e52'); }
  P.r(0, 0, 1, 0.03, '#d6d8da'); P.r(0, 0.97, 1, 0.03, '#8d9194'); P.r(0, 0, 0.03, 1, '#c6c8ca'); P.r(0.5, 0, 0.02, 1, '#c6c8ca');
});
/** Roof water tanks (stainless or beige plastic) — u around the tank, v along it. */
def('TANK', 2, (P) => {
  P.g(0, 0, 0.5, 1, '#f4f4f0', '#9da2a4', 0, true); P.g(0.5, 0, 0.5, 1, '#9da2a4', '#d8dad8', 0, true);
  for (const y of [0.18, 0.5, 0.82]) { P.r(0, y, 1, 0.025, 'rgba(60,60,60,0.35)'); }
  for (let i = 0; i < 5; i++) P.g(P.rnd(), 0.3 + P.rnd() * 0.3, 0.02, 0.3, 'rgba(110,80,50,0.25)', 'rgba(110,80,50,0)');
});
/** Outdoor air-conditioner unit (front face). */
def('ACU', 1, (P) => {
  P.clear('#e6e6e0'); P.r(0, 0.9, 1, 0.1, '#bdbdb6'); P.r(0, 0, 1, 0.04, '#f6f6f2');
  P.disc(0.36, 0.48, 0.3, '#3a3d40'); P.disc(0.36, 0.48, 0.27, '#55595c');
  for (let i = -3; i <= 3; i++) P.r(0.09, 0.48 + i * 0.07, 0.54, 0.018, '#2c2f32');
  P.r(0.76, 0.2, 0.17, 0.6, '#d0d0ca'); P.g(0.0, 0.0, 1, 1, 'rgba(0,0,0,0)', 'rgba(90,70,40,0.18)');
});
/** Satellite dish (front: dish, back: grey). */
def('DISH', 1, (P) => {
  P.clear('#c9cbca'); P.disc(0.5, 0.5, 0.49, '#f2f2ee'); P.disc(0.47, 0.47, 0.36, '#e4e4de'); P.disc(0.5, 0.5, 0.06, '#5a5d60');
});
/** Wooden clapboard siding: boards take the house colour, trims stay a little lighter. */
def('CLAP', 2, (P) => { clapboard(P); });
function clapboard(P, rows = 16) {
  if (P.photo) { P.clear('#e2dfd8'); return; }        // the photographic timber set (slot 8) supplies the boards
  P.clear('#dedbd4');
  for (let r = 0; r < rows; r++) {
    const y = r / rows;
    P.g(0, y, 1, 1 / rows, '#ecebe6', '#c9c5bc');
    P.r(0, y + 1 / rows - 0.008, 1, 0.008, 'rgba(30,20,10,0.42)');
    if (P.rnd() < 0.35) P.r(P.rnd() * 0.8, y, 0.1 + P.rnd() * 0.3, 1 / rows, `rgba(${P.rnd() < 0.5 ? '255,255,255' : '60,40,20'},${0.05 + P.rnd() * 0.08})`);
  }
  for (let i = 0; i < 4; i++) P.g(P.rnd(), P.rnd() * 0.5, 0.01 + P.rnd() * 0.02, 0.3 + P.rnd() * 0.4, 'rgba(70,50,30,0.16)', 'rgba(70,50,30,0)');
}
/** Moulded cornice band (u along the facade, v over the band height): light stone, deep shadow under the drip. */
def('CORNICE', 2, (P) => {
  P.clear('#efe9dc');
  P.r(0, 0, 1, 0.12, '#f7f3ea'); P.r(0, 0.12, 1, 0.05, '#bdb5a5'); P.r(0, 0.17, 1, 0.18, '#ece5d6'); P.g(0, 0.35, 1, 0.12, '#aaa292', '#6d665a');
  for (let i = 0; i < 12; i++) { P.r(i / 12 + 0.01, 0.47, 0.045, 0.2, '#e8e1d2'); P.r(i / 12 + 0.055, 0.47, 0.01, 0.2, 'rgba(40,30,20,0.4)'); }
  P.g(0, 0.47, 1, 0.2, 'rgba(0,0,0,0.12)', 'rgba(0,0,0,0)'); P.r(0, 0.67, 1, 0.08, '#f2ece0'); P.r(0, 0.75, 1, 0.06, '#c9c1b0'); P.r(0, 0.81, 1, 0.19, '#e6dfcf');
  P.r(0, 0.96, 1, 0.04, 'rgba(60,50,40,0.35)');
});
/** Blank party wall (exposed where a lower neighbour stops): patched render, damp, a faded painted advert on some. */
def('FIRE', 4, (P, k) => {
  wall(P, '#e5e0d6', 0.3, 0.35);
  for (let i = 0; i < 5; i++) P.r(P.rnd() * 0.8, P.rnd() * 0.8, 0.1 + P.rnd() * 0.25, 0.08 + P.rnd() * 0.2, `rgba(${P.rnd() < 0.5 ? '255,255,250' : '120,110,95'},${0.12 + P.rnd() * 0.14})`);
  for (let i = 0; i < 6; i++) P.g(P.rnd(), 0, 0.01 + P.rnd() * 0.03, 0.4 + P.rnd() * 0.6, 'rgba(70,60,50,0.2)', 'rgba(70,60,50,0)');
  if (k === 1) { P.r(0, 0.42, 1, 0.3, 'rgba(170,140,110,0.28)'); for (let i = 0; i < 9; i++) P.r(0.04 + i * 0.105, 0.44 + (i % 3) * 0.08, 0.06 + (i % 2) * 0.03, 0.06, 'rgba(160,165,170,0.5)'); }
  P.r(0, 0, 1, 0.012, SOFT);
}, 2);

// ---------------------------------------------------------------- shared window parts
/** Istanbul residential window: PVC / aluminium / wood frame, rolling-shutter box, marble sill, glass + curtains. */
function resWin(P, x, y, w, h, o = {}) {
  const fc = o.frame || FRAMES.pvc, f = 0.016;
  if (o.box !== false) { P.r(x - 0.012, y - 0.07, w + 0.024, 0.062, o.boxCol || fc); P.r(x - 0.012, y - 0.016, w + 0.024, 0.008, 'rgba(0,0,0,0.3)'); P.r(x + 0.01, y - 0.03, w - 0.02, 0.006, 'rgba(0,0,0,0.25)'); }
  P.r(x - f, y - f, w + 2 * f, h + 2 * f, fc);
  P.g(x, y, w, h, o.g0 || GLASS0, o.g1 || GLASS1, o.glass ?? GL);
  P.g(x, y, w, h * 0.3, 'rgba(200,220,235,0.18)', 'rgba(200,220,235,0)');
  if (o.tulle) P.g(x, y + h * (1 - o.tulle), w, h * o.tulle, '#e9e7e0', '#cfccc2', FAB);
  if (o.curtain) { P.r(x, y, w * 0.24, h, o.curtain, FAB); P.r(x + w * 0.76, y, w * 0.24, h, o.curtain, FAB); P.r(x + w * 0.235, y, w * 0.01, h, 'rgba(0,0,0,0.25)'); }
  if (o.blind) { for (let yy = y; yy < y + h * o.blind; yy += 0.012) P.r(x, yy, w, 0.008, '#e8e2d2', FAB); }
  const mv = o.mv ?? 1;
  for (let i = 1; i <= mv; i++) P.r(x + (w * i) / (mv + 1) - f * 0.5, y, f, h, fc);
  if (o.transom) P.r(x, y + h * o.transom, w, f, fc);
  P.g(x, y, w, 0.025, 'rgba(0,0,0,0.4)', 'rgba(0,0,0,0)');
  if (o.sill !== false) { P.r(x - 0.03, y + h + f, w + 0.06, 0.02, '#f1eee6'); P.r(x - 0.03, y + h + f + 0.02, w + 0.06, 0.01, SHADOW); }
}
function acUnit(P, x, y, s = 1) {
  const w = 0.2 * s, h = 0.14 * s;
  P.r(x, y, w, h, '#e4e4de'); P.r(x, y + h - 0.012, w, 0.012, '#aeaea6');
  P.disc(x + w * 0.36, y + h * 0.5, h * 0.36, '#43474a'); for (let i = -2; i <= 2; i++) P.r(x + w * 0.1, y + h * 0.5 + i * h * 0.13, w * 0.52, 0.006, '#2a2d30');
  P.r(x, y + h, w, 0.012, SHADOW); P.r(x + w * 0.2, y + h, 0.006, 0.03, '#555'); P.r(x + w * 0.8, y + h, 0.006, 0.03, '#555');
  P.g(x + w * 0.5, y + h + 0.012, 0.006, 0.25, 'rgba(60,50,40,0.25)', 'rgba(60,50,40,0)');
}
function pots(P, x, y, w) {
  for (let i = 0; i < 4; i++) { const px = x + (i + 0.2) * (w / 4); P.r(px, y - 0.04, w / 6, 0.045, i & 1 ? '#a85a34' : '#c06a3c'); P.disc(px + w / 12, y - 0.05, w / 9, i === 2 ? '#c2335a' : '#3f7a36'); }
}
function dish(P, cx, cy, r) {
  P.disc(cx, cy, r, '#efefea'); P.disc(cx - r * 0.1, cy - r * 0.1, r * 0.75, '#e0e0da'); P.r(cx + r * 0.1, cy, r * 1.0, 0.007, '#555'); P.disc(cx + r * 1.05, cy, r * 0.12, '#333');
}
function laundry(P, x, y, w) {
  P.r(x, y, w, 0.005, '#777');
  const cols = ['#e8e3da', '#3d6ea8', '#c94b4b', '#f1d36b', '#ffffff', '#7a9a5a', '#d98bb0', '#4a4a4a'];
  let px = x + 0.01;
  while (px < x + w - 0.06) { const cw = 0.03 + P.rnd() * 0.06, ch = 0.06 + P.rnd() * 0.12; P.r(px, y, cw, ch, cols[(P.rnd() * cols.length) | 0]); P.r(px, y + ch - 0.006, cw, 0.006, 'rgba(0,0,0,0.2)'); px += cw + 0.008; }
}
function grille(P, x, y, w, h, col = '#2a2c2e') {
  for (let i = 0; i <= 6; i++) P.r(x + (i * w) / 6 - 0.004, y, 0.008, h, col);
  P.r(x, y + h * 0.33, w, 0.008, col); P.r(x, y + h * 0.66, w, 0.008, col);
}
/** Rolled metal shop shutter (kepenk), closed or down to `down` (0..1 of the opening). */
function kepenk(P, x, y, w, h, down = 1, tag = false) {
  const hh = h * down;
  P.r(x - 0.01, y - 0.045, w + 0.02, 0.045, '#7d8083', SHUT);
  P.g(x, y, w, hh, '#a7abad', '#8a8e90', SHUT);
  for (let yy = y + 0.012; yy < y + hh; yy += 0.024) { P.r(x, yy, w, 0.006, 'rgba(0,0,0,0.28)'); P.r(x, yy + 0.006, w, 0.004, 'rgba(255,255,255,0.22)'); }
  if (tag) { // a spray-painted tag: a few loose looping strokes
    const c = ['#1d1d1d', '#a8283e', '#2a52a0', '#2b2b2b'][(P.rnd() * 4) | 0];
    for (const g of [P.ctx, P.mctx]) {
      g.save(); g.strokeStyle = g === P.ctx ? c : 'rgb(77,77,77)'; g.lineWidth = Math.max(1, P.S * 0.012); g.lineCap = 'round'; g.beginPath();
      let px = x + w * 0.2, py = y + hh * 0.6; g.moveTo(px * P.S, py * P.S);
      for (let i = 0; i < 9; i++) { const nx = px + w * (0.03 + P.rnd() * 0.06), ny = y + hh * (0.35 + P.rnd() * 0.4); g.quadraticCurveTo((px + nx) / 2 * P.S, (py - hh * 0.25) * P.S, nx * P.S, ny * P.S); px = nx; py = ny; }
      g.stroke(); g.restore();
    }
  }
  P.r(x, y + hh - 0.012, w, 0.012, '#5d6063', SHUT);
}

// ---------------------------------------------------------------- Istanbul apartments (bay 3.4 m × floor 3.1 m)
const CURT = ['#d9cfb8', '#c9b38f', '#e0d8cc', '#b9a58a'];
/** Single window bay, four flats' worth of variety (frames, tulle, curtains, AC unit, pots). */
def('APT_W', 3.4, (P, k) => {
  wall(P, '#ece8df'); floorLine(P, '#ddd8cc');
  const x = 0.27, y = 0.22, w = 0.46, h = 0.5;
  const frame = [FRAMES.pvc, FRAMES.alu, FRAMES.pvc, FRAMES.wood][k];
  resWin(P, x, y, w, h, { frame, tulle: k === 0 ? 0.6 : k === 3 ? 1 : 0, curtain: k === 2 ? '#d8d0c0' : k === 0 ? CURT[1] : null, blind: k === 1 ? 0.35 : 0, boxCol: k === 3 ? '#d9d3c4' : null });
  if (k === 1) acUnit(P, x + w + 0.04, y + h - 0.02);
  if (k === 2) pots(P, x, y + h + 0.016, w);
  if (k === 3) acUnit(P, x - 0.25, y + 0.2, 0.9);
}, 4);
/** Balcony door + window (behind a balcony band). */
def('APT_D', 3.4, (P, k) => {
  wall(P, '#ece8df'); floorLine(P, '#ddd8cc');
  resWin(P, 0.12, 0.2, 0.28, 0.76, { frame: k ? FRAMES.alu : FRAMES.pvc, tulle: 0.9, sill: false, mv: 0, transom: 0.7 });
  resWin(P, 0.5, 0.25, 0.38, 0.46, { frame: k ? FRAMES.alu : FRAMES.pvc, curtain: CURT[k + 1], tulle: k ? 0 : 0.5 });
}, 2);
/** Living-room bay: one wide window (often a newer PVC replacement). */
def('APT_L', 3.4, (P, k) => {
  wall(P, '#ece8df'); floorLine(P, '#ddd8cc');
  resWin(P, 0.14, 0.25, 0.72, 0.46, { frame: k ? FRAMES.grey : FRAMES.pvc, mv: 2, tulle: k ? 0.5 : 0.75, curtain: CURT[k * 2] });
  if (k) acUnit(P, 0.66, 0.78, 0.9);
}, 2);
/** Kitchen / bathroom bay (side walls): small high window + vent. */
def('APT_S', 3.4, (P, k) => {
  wall(P, '#ece8df'); floorLine(P, '#ddd8cc');
  resWin(P, 0.14, 0.24, 0.3, 0.42, { frame: FRAMES.pvc, mv: 1, tulle: 0.7, box: k === 0 });
  resWin(P, 0.6, 0.22, 0.24, 0.24, { frame: k ? FRAMES.alu : FRAMES.pvc, mv: 0, glass: GP, g0: '#8a9aa0', g1: '#5d6a70', box: false });
  if (k) acUnit(P, 0.6, 0.6, 0.85);
}, 2);
/** Stair core: half-landing window between floors (glass block or small window). */
def('STAIR', 2.2, (P, k) => {
  wall(P, '#e6e1d6'); floorLine(P, '#ddd8cc');
  if (k) { P.r(0.2, 0.34, 0.6, 0.5, '#d8d6cf'); for (let i = 0; i < 4; i++) for (let j = 0; j < 5; j++) P.r(0.215 + i * 0.145, 0.355 + j * 0.095, 0.13, 0.08, '#b9c6c9', GP); }
  else resWin(P, 0.25, 0.42, 0.5, 0.38, { frame: FRAMES.pvc, glass: GP, mv: 1, box: false });
}, 2);
/** Apartment entrance (aluminium glass door, canopy zone, intercom, house number). */
def('APT_E', 3.4, (P, k) => {
  wall(P, '#d6d0c3'); P.r(0, 0, 1, 0.06, '#c4bdae');
  const dc = k ? '#2f3133' : '#8e8f8c';
  P.r(0.27, 0.18, 0.46, 0.82, '#bfb8a8'); P.r(0.3, 0.21, 0.4, 0.79, dc);
  P.g(0.33, 0.25, 0.16, 0.7, '#7d939e', '#2c3a42', GP); P.g(0.51, 0.25, 0.16, 0.7, '#7d939e', '#2c3a42', GP);
  P.r(0.33, 0.25, 0.34, 0.12, '#93a7b0', GP); P.r(0.3, 0.37, 0.4, 0.012, dc);
  P.r(0.76, 0.5, 0.06, 0.1, '#bbb'); P.r(0.77, 0.51, 0.04, 0.08, '#444'); P.r(0.36, 0.08, 0.1, 0.07, '#1f4e8c'); P.text(String(12 + k * 27), 0.41, 0.115, 0.08, 0.05, '#fff');
  P.r(0, 0.95, 1, 0.05, '#9c9688');
}, 2);
/** Raised ground floor flat: window with an iron grille. */
def('APT_R', 3.4, (P, k) => {
  wall(P, '#d6d0c3'); floorLine(P, '#c9c2b2');
  resWin(P, 0.29, 0.22, 0.42, 0.46, { frame: k ? FRAMES.alu : FRAMES.pvc, tulle: 0.8 });
  grille(P, 0.28, 0.21, 0.44, 0.48, k ? '#2a2c2e' : '#e8e6e0');
  P.r(0, 0.86, 1, 0.14, '#b8b1a1'); P.r(0, 0.86, 1, 0.012, SOFT);
}, 2);
/** Ground-floor shop (bay 3.4 × ground floor): sign zone on top (3D sign boards go there), lit interiors. */
const GOODS = [['#d9a441', '#b8433a', '#e9dcc0', '#5a8a6a', '#c97b3a', '#3a6ea5'], ['#f4f4f0', '#8fcf9a', '#ffffff', '#3a9a5a', '#dfe9e2', '#c6e8cf'],
  ['#d8d4cf', '#2b2b2b', '#f0e6d6', '#9a7656', '#ffffff', '#3d3d3d'], ['#7b4a2a', '#e6c88f', '#b8433a', '#f1e3c4', '#5a3a22', '#e09a3a']];
def('SHOP', 3.4, (P, k) => {
  wall(P, '#cfc9bc'); P.r(0, 0, 1, 0.04, '#bfb8a8');
  P.r(0.02, 0.05, 0.96, 0.17, '#34373a'); P.r(0.02, 0.215, 0.96, 0.012, 'rgba(0,0,0,0.5)');
  const fr = k === 2 ? '#c9cbcc' : '#3a3c3f';
  P.r(0.02, 0.23, 0.96, 0.77, fr);
  if (k >= 4) { // closed (or half-down) rolled shutter
    if (k === 5) { shopInside(P, 0, fr); kepenk(P, 0.045, 0.255, 0.91, 0.745, 0.42); }
    else kepenk(P, 0.045, 0.255, 0.91, 0.745, 1, true);
  } else shopInside(P, k, fr);
  P.r(0, 0.955, 1, 0.045, '#8f8878');
}, 6);
function shopInside(P, k, fr) {
  const G = GOODS[k];
  P.g(0.045, 0.26, 0.6, 0.66, k === 1 ? '#e9efe9' : '#9aa6a9', k === 1 ? '#b9c4bd' : '#4a5357', GP);
  if (k === 2) { for (let i = 0; i < 3; i++) { P.r(0.08 + i * 0.19, 0.32, 0.12, 0.24, '#c8d4da', GP); P.r(0.09 + i * 0.19, 0.6, 0.1, 0.12, '#2b2b2b', FAB); P.r(0.12 + i * 0.19, 0.72, 0.03, 0.12, '#555', FAB); } }
  else if (k === 3) { for (let i = 0; i < 3; i++) { P.r(0.08 + i * 0.19, 0.66, 0.13, 0.03, '#f1e3c4', FAB); P.r(0.135 + i * 0.19, 0.69, 0.02, 0.16, '#5a3a22', FAB); } P.g(0.045, 0.26, 0.6, 0.2, 'rgba(255,200,120,0.4)', 'rgba(255,200,120,0)'); }
  else for (let s = 0; s < 3; s++) { P.r(0.05, 0.36 + s * 0.17, 0.59, 0.012, '#6b6b6b', FAB); for (let i = 0; i < 9; i++) P.r(0.06 + i * 0.064, 0.3 + s * 0.17, 0.05, 0.06, G[(i + s * 2) % G.length], FAB); }
  P.r(0.045, 0.84, 0.6, 0.12, fr); P.r(0.33, 0.26, 0.012, 0.58, fr);
  P.g(0.68, 0.26, 0.26, 0.74, '#6e848f', '#26323a', GP); P.r(0.665, 0.26, 0.016, 0.74, fr); P.r(0.68, 0.6, 0.26, 0.012, fr); P.r(0.72, 0.62, 0.012, 0.08, '#c9cdd0');
}
/** Balcony band front (bay × band height ≈ 1.25 m): slab edge, then one of five balconies. */
def('BAL', 3.4, (P, k) => {
  P.clear('#6b655c'); P.g(0, 0, 1, 0.84, '#4e4a44', '#6f695f');
  resWin(P, 0.12, -0.25, 0.3, 0.95, { frame: FRAMES.pvc, tulle: 0.8, sill: false, mv: 0, box: false, glass: GP });
  P.r(0, 0.84, 1, 0.16, '#e2ddd2'); P.r(0, 0.84, 1, 0.014, '#f4f1ea'); P.r(0, 0.985, 1, 0.015, 'rgba(0,0,0,0.35)');
  if (k === 3) { // solid parapet (takes the building colour) with a coping
    P.r(0, 0.06, 1, 0.78, '#e8e4da'); P.r(0, 0.06, 1, 0.05, '#f6f4ee'); P.r(0, 0.11, 1, 0.012, SHADOW);
    P.g(0, 0.12, 1, 0.72, 'rgba(0,0,0,0)', 'rgba(60,50,40,0.1)'); pots(P, 0.55, 0.06, 0.35);
    return;
  }
  if (k === 2) { // glazed-in balcony (aluminium sliding windows over a low wall)
    P.r(0, 0.5, 1, 0.34, '#e8e4da'); P.r(0, 0.5, 1, 0.012, SHADOW);
    P.r(0, 0, 1, 0.5, '#d6d6d0'); for (let i = 0; i < 4; i++) { P.g(0.015 + i * 0.247, 0.02, 0.225, 0.46, '#6f828c', '#2f3b42', GP); if (i === 1 || i === 2) P.r(0.015 + i * 0.247, 0.02, 0.225, 0.46, i === 1 ? '#d9d1bf' : '#cfc4a8', FAB); }
    return;
  }
  // open balcony with an iron railing; things behind the bars
  if (k === 0) { P.r(0.55, 0.42, 0.08, 0.42, '#9a7a5a'); P.r(0.6, 0.5, 0.18, 0.04, '#9a7a5a'); P.disc(0.85, 0.52, 0.09, '#3f7a36'); P.r(0.81, 0.6, 0.08, 0.24, '#b5653a'); P.disc(0.3, 0.6, 0.07, '#4f8a3f'); P.r(0.27, 0.66, 0.06, 0.18, '#c06a3c'); }
  else if (k === 1) { laundry(P, 0.05, 0.08, 0.9); dish(P, 0.83, 0.55, 0.11); }
  else { P.r(0.08, 0.45, 0.3, 0.06, '#d8d8d2'); P.r(0.1, 0.51, 0.02, 0.33, '#d8d8d2'); P.r(0.34, 0.51, 0.02, 0.33, '#d8d8d2'); P.r(0.5, 0.0, 0.42, 0.5, '#b89a62'); for (let i = 0; i < 20; i++) P.r(0.5 + i * 0.021, 0, 0.006, 0.5, 'rgba(70,50,20,0.4)'); acUnit(P, 0.62, 0.56, 1.1); }
  const rc = k === 1 ? '#e8e6e0' : '#26282a';
  P.r(0, 0.24, 1, 0.03, rc); P.r(0, 0.8, 1, 0.02, rc);
  for (let i = 0; i < 24; i++) P.r(i / 24 + 0.01, 0.26, 0.007, 0.56, rc);
  if (k === 0) for (let i = 0; i < 6; i++) P.r(i / 6 + 0.02, 0.4, 0.13, 0.008, rc);
}, 5);

// ---------------------------------------------------------------- 19th-century masonry (Beyoğlu / Pera; bay 3.6 × floor 3.8)
function pilasters(P) {
  for (const x of [0, 0.94]) { P.r(x, 0, 0.06, 1, '#f1ebdf'); P.r(x + (x ? 0 : 0.054), 0, 0.006, 1, 'rgba(40,30,20,0.25)'); }
  P.r(0, 0.955, 1, 0.045, '#e9e2d2'); P.r(0, 0.95, 1, 0.008, 'rgba(255,255,255,0.4)'); P.r(0, 0.992, 1, 0.008, SHADOW);
}
def('MAS_W', 3.6, (P, k) => {
  wall(P, '#e8e2d6', 0.2, 0.2); pilasters(P);
  const x = 0.33, y = 0.2, w = 0.34, h = 0.56;
  P.r(x - 0.05, y - 0.05, w + 0.1, h + 0.08, '#f2ecdf'); P.r(x - 0.05, y + h + 0.03, w + 0.1, 0.01, SHADOW);
  P.arch(x - 0.03, y - 0.035, w + 0.06, h + 0.04, '#f6f1e6');
  P.r(x - 0.08, y - 0.12, w + 0.16, 0.035, '#f6f1e6'); P.r(x - 0.08, y - 0.085, w + 0.16, 0.012, SHADOW); P.poly([x - 0.07, y - 0.12, x + w / 2, y - 0.17, x + w + 0.07, y - 0.12], '#efe8da');
  P.r(x + w / 2 - 0.025, y - 0.04, 0.05, 0.06, '#efe8da');
  P.arch(x, y, w, h, GLASS1, GP); P.g(x, y + 0.1, w, h - 0.1, GLASS0, GLASS1, GP);
  P.r(x + w / 2 - 0.006, y + 0.08, 0.012, h - 0.08, '#e6dcc8'); P.r(x, y + h * 0.3, w, 0.01, '#e6dcc8');
  if (k === 0) { P.r(x + 0.02, y + 0.17, w * 0.25, h - 0.17, '#d7cbb0', FAB); P.r(x + w * 0.73, y + 0.17, w * 0.25, h - 0.17, '#d7cbb0', FAB); }
  if (k === 1) { shutterPair(P, x, y + 0.08, w, h - 0.08, '#3c5a4a', '#24392e'); }
  if (k === 2) { P.r(x, y + 0.2, w, h - 0.2, '#e3dccb', FAB); P.r(x - 0.09, y + h, w + 0.18, 0.025, '#f1ebdf'); P.r(x - 0.08, y + h - 0.16, w + 0.16, 0.01, '#1f2124'); for (let i = 0; i <= 12; i++) { P.r(x - 0.08 + i * ((w + 0.16) / 12), y + h - 0.16, 0.006, 0.17, '#1f2124'); } for (let i = 0; i < 6; i++) P.disc(x - 0.04 + i * 0.09, y + h - 0.08, 0.025, '#1f2124'); }
}, 3);
function shutterPair(P, x, y, w, h, c, d) {
  for (const sx of [x, x + w / 2]) { P.r(sx, y, w / 2, h, c, SHUT); for (let yy = y + 0.015; yy < y + h - 0.01; yy += 0.02) P.r(sx + 0.01, yy, w / 2 - 0.02, 0.007, d, SHUT); P.r(sx, y, 0.006, h, d, SHUT); }
}
def('MAS_G', 3.6, (P, k) => {
  stoneWall(P, 7, '#d9d1c0'); P.r(0, 0, 1, 0.07, '#ebe4d6'); P.r(0, 0.07, 1, 0.012, SHADOW);
  const x = 0.14, y = 0.18, w = 0.72, h = 0.82;
  P.arch(x - 0.03, y - 0.03, w + 0.06, h + 0.03, '#ece5d7'); P.r(x + w / 2 - 0.035, y - 0.03, 0.07, 0.08, '#f4efe4');
  P.arch(x, y, w, h, '#2b2e31');
  if (k === 0) { // a lit shop behind a glazed arch: back-wall shelves, counter, a hanging lamp
    P.arch(x + 0.02, y + 0.02, w - 0.04, h - 0.02, '#6d7c82', GP); P.g(x + 0.02, y + 0.38, w - 0.04, 0.44, '#b9ae98', '#6b6253', GP);
    for (let s = 0; s < 3; s++) { const sy = y + 0.42 + s * 0.11; P.r(x + 0.06, sy + 0.06, w - 0.12, 0.008, '#4a3a2a', FAB); for (let i = 0; i < 14; i++) if (P.rnd() < 0.8) P.r(x + 0.07 + i * 0.042, sy + 0.06 - 0.03 - P.rnd() * 0.025, 0.028, 0.03 + P.rnd() * 0.02, GOODS[(s + i) % 4][(i * 7 + s) % 6], FAB); }
    P.r(x + 0.1, y + 0.72, w * 0.45, 0.1, '#5a4030', FAB); P.r(x + w * 0.55, y + 0.36, 0.006, 0.08, '#333'); P.disc(x + w * 0.55, y + 0.45, 0.025, '#f4d9a0', GP);
    P.r(x + 0.02, y + 0.36, w - 0.04, 0.012, '#2b2e31'); P.r(x + w / 2 - 0.006, y + 0.36, 0.012, h - 0.36, '#2b2e31'); }
  else if (k === 1) { P.arch(x + 0.02, y + 0.02, w - 0.04, 0.34, '#55666e', GP); kepenk(P, x + 0.02, y + 0.36, w - 0.04, h - 0.36, 1, true); }
  else { P.arch(x + 0.02, y + 0.02, w - 0.04, 0.3, '#3b4a52', GP); for (let i = 1; i < 4; i++) P.r(x + 0.02 + i * (w - 0.04) / 4, y + 0.06, 0.008, 0.28, '#2b2e31'); door(P, x + 0.1, y + 0.33, w - 0.2, h - 0.33, '#4a2e1c', '#2f1c10', { frame: '#2b2e31' }); }
}, 3);
/** Red-brick variant of the Pera block (stone trim, segmental arches). */
def('BRK_W', 3.6, (P, k) => {
  brick(P); pilasters(P);
  const x = 0.33, y = 0.22, w = 0.34, h = 0.54;
  P.r(x - 0.05, y - 0.06, w + 0.1, h + 0.1, '#e9e2d2'); P.r(x - 0.05, y + h + 0.04, w + 0.1, 0.012, SHADOW);
  for (let i = 0; i < 7; i++) P.r(x - 0.05 + i * ((w + 0.1) / 7), y - 0.1, (w + 0.1) / 7 - 0.006, 0.04, i === 3 ? '#f4efe4' : '#e3dbc9');
  P.g(x, y, w, h, GLASS0, GLASS1, GP); P.r(x + w / 2 - 0.006, y, 0.012, h, '#e9e2d2'); P.r(x, y + h * 0.35, w, 0.01, '#e9e2d2');
  if (k) { for (const sx of [x - 0.13, x + w + 0.01]) { P.r(sx, y, 0.12, h, '#3c5a4a'); for (let yy = y + 0.015; yy < y + h; yy += 0.022) P.r(sx + 0.01, yy, 0.1, 0.007, '#24392e'); } P.r(x, y + h * 0.4, w, h * 0.6, '#ddd3bd', FAB); }
  else { P.r(x, y, w * 0.22, h, '#cdbf9f', FAB); P.r(x + w * 0.78, y, w * 0.22, h, '#cdbf9f', FAB); }
}, 2);
function brick(P) {
  P.clear('#6a5f56');
  const rows = 26;
  for (let r = 0; r < rows; r++) for (let c = 0; c < 9; c++) {
    const x = (c + (r & 1) * 0.5) / 9 - 0.05, y = r / rows;
    // sooty, weathered Pera brick: dull reds and browns, a few blackened headers
    const t = P.rnd(); P.r(x, y, 1 / 9 - 0.008, 1 / rows - 0.008, t < 0.3 ? '#7e4a3a' : t < 0.6 ? '#8e5a47' : t < 0.82 ? '#744537' : t < 0.94 ? '#5c4038' : '#4a3a34');
  }
  for (let r = 0; r < rows; r++) P.r(0, r / rows - 0.003, 1, 0.005, '#8c7f70');
  if (!P.photo) P.grain(0.18, 0.25);
}

// ---------------------------------------------------------------- Ottoman timber houses (bay 2.8 × floor 3.0)
def('WOOD_W', 2.8, (P, k) => {
  clapboard(P, 18);
  for (const x of [0, 0.955]) P.r(x, 0, 0.045, 1, '#f2efe8');
  P.r(0, 0.955, 1, 0.045, '#f2efe8'); P.r(0, 0.95, 1, 0.006, SHADOW);
  for (const x of [0.2, 0.56]) {
    const y = 0.17, w = 0.24, h = 0.6;
    P.r(x - 0.035, y - 0.06, w + 0.07, 0.05, '#f5f2ea'); P.r(x - 0.035, y - 0.01, w + 0.07, 0.008, SHADOW);
    P.r(x - 0.02, y - 0.01, w + 0.04, h + 0.03, '#f5f2ea');
    P.g(x, y, w, h, '#6d7b84', '#38434a', GP); P.g(x, y + h * 0.35, w, h * 0.65, '#e4e0d6', '#cbc6ba', FAB); P.r(x + w / 2 - 0.008, y, 0.016, h, '#f5f2ea'); P.r(x, y + h * 0.5, w, 0.016, '#f5f2ea'); P.r(x, y + h * 0.25, w, 0.01, '#f5f2ea');
    if (k === 0) { P.r(x, y, w, h, '#e3dccb', FAB); P.r(x + w / 2 - 0.006, y, 0.012, h, '#f5f2ea'); for (let i = 1; i < 3; i++) P.r(x, y + (h * i) / 3, w, 0.01, '#f5f2ea'); }
    if (k === 1) { // kafes: timber lattice over the lower half
      for (let i = 0; i <= 8; i++) { P.r(x + (i * w) / 8 - 0.003, y + h * 0.45, 0.006, h * 0.55, '#5a3d26'); }
      for (let j = 0; j <= 6; j++) P.r(x, y + h * 0.45 + (j * h * 0.55) / 6, w, 0.006, '#5a3d26');
    }
    if (k === 2) { const c = x < 0.4 ? '#2f4f3f' : '#2f4f3f'; P.r(x - 0.12, y, 0.11, h, c, SHUT); P.r(x + w + 0.01, y, 0.11, h, c, SHUT); for (let yy = y + 0.02; yy < y + h; yy += 0.03) { P.r(x - 0.11, yy, 0.09, 0.008, '#1e3328', SHUT); P.r(x + w + 0.02, yy, 0.09, 0.008, '#1e3328', SHUT); } }
    P.r(x - 0.03, y + h + 0.02, w + 0.06, 0.02, '#ece7dc'); P.r(x - 0.03, y + h + 0.04, w + 0.06, 0.008, SHADOW);
  }
}, 3);
/** Cumba (projecting bay) face: a band of close-set windows. */
def('CUMBA', 2.4, (P, k) => {
  clapboard(P, 18); P.r(0, 0.955, 1, 0.045, '#f2efe8');
  for (let i = 0; i < 3; i++) {
    const x = 0.06 + i * 0.31, y = 0.18, w = 0.26, h = 0.56;
    P.r(x - 0.015, y - 0.015, w + 0.03, h + 0.03, '#f5f2ea'); P.g(x, y, w, h, GLASS0, GLASS1, GP); P.r(x, y + h * 0.42, w, 0.01, '#f5f2ea');
    if (k) { for (let j = 0; j <= 5; j++) P.r(x + (j * w) / 5 - 0.003, y + h * 0.42, 0.006, h * 0.58, '#5a3d26'); P.r(x, y, w, h * 0.42, '#e2d9c4', FAB); }
    else P.r(x, y + h * 0.42, w, h * 0.58, '#ddd3bd', FAB);
  }
  P.r(0, 0.84, 1, 0.025, '#f5f2ea'); P.r(0, 0.865, 1, 0.008, SHADOW);
}, 2);
/** Masonry ground floor of a timber house: rubble stone, small barred window, door on k = 1. */
def('WOOD_G', 2.8, (P, k) => {
  stoneWall(P, 8, '#cfc6b2'); P.r(0, 0, 1, 0.07, '#e9e2d0'); P.r(0, 0.07, 1, 0.012, SHADOW);
  if (k) { P.r(0.28, 0.24, 0.44, 0.76, '#e3dccb'); door(P, 0.31, 0.28, 0.38, 0.72, '#6a3f22', '#45281a', { frame: '#3b2414' }); P.r(0.28, 0.17, 0.44, 0.06, '#5a3d26'); }
  else { resWin(P, 0.34, 0.3, 0.32, 0.36, { frame: '#f5f2ea', mv: 1, glass: GP, box: false, tulle: 0.7 }); grille(P, 0.33, 0.29, 0.34, 0.38); }
}, 2);

// ---------------------------------------------------------------- gecekondu / unfinished blocks (bay 3.2 × floor 2.9)
def('GEC_W', 3.2, (P, k) => {
  brick(P);
  P.r(0, 0, 1, 0.1, '#a8a49b'); P.r(0, 0, 0.08, 1, '#a8a49b'); P.r(0, 0.1, 1, 0.008, SHADOW);
  if (k) { P.r(0.08, 0.1, 0.55, 0.9, '#d8d0bf'); P.r(0.08, 0.1, 0.008, 0.9, SHADOW); }
  resWin(P, 0.3, 0.3, 0.36, 0.4, { frame: k ? FRAMES.pvc : FRAMES.wood, glass: GL, box: false, curtain: '#c9b38f', mv: 1 });
  if (!k) P.r(0.72, 0.4, 0.016, 0.6, '#6f7072');
  for (let i = 0; i < 3; i++) P.g(0.2 + i * 0.3, 0.1, 0.012, 0.3, 'rgba(60,40,30,0.25)', 'rgba(60,40,30,0)');
}, 2);

// ---------------------------------------------------------------- offices (bay 3.6 m)
def('OFF_BAND', 3.6, (P, k) => {
  wall(P, '#e2dfd8', 0.2, 0.15);
  P.r(0, 0.14, 1, 0.5, '#30353a'); P.g(0, 0.155, 1, 0.47, '#7d99ab', '#405464', GP);
  if (k) P.r(0.51, 0.155, 0.48, 0.2, '#dcd8cc', FAB); else P.r(0.02, 0.155, 0.47, 0.32, '#e2ded2', FAB);
  P.r(0.495, 0.155, 0.014, 0.47, '#30353a'); P.r(0, 0.155, 0.007, 0.47, '#30353a'); P.r(0.993, 0.155, 0.007, 0.47, '#30353a');
  P.r(0, 0.64, 1, 0.012, SHADOW); P.r(0, 0.985, 1, 0.015, SOFT); P.r(0, 0.125, 1, 0.015, SOFT);
}, 2);
def('OFF_GRID', 3.6, (P, k) => {
  wall(P, '#dedad2', 0.3, 0.25); P.r(0, 0, 0.012, 1, SOFT); P.r(0, 0.985, 1, 0.015, SHADOW);
  P.r(0.1, 0.16, 0.8, 0.62, '#b9b4a8'); P.r(0.1, 0.16, 0.8, 0.02, SHADOW);
  for (const x of [0.14, 0.53]) { P.r(x - 0.012, 0.188, 0.354, 0.564, '#3a3f44'); P.g(x, 0.2, 0.33, 0.54, '#6f8a9b', '#33444f', GP); if ((x > 0.5) === !!k) P.r(x, 0.2, 0.33, 0.2, '#e2ded2', FAB); }
  if (k) acUnit(P, 0.4, 0.8, 0.9);
}, 2);
def('OFF_G', 3.6, (P, k) => {
  wall(P, '#cfcac0', 0.25, 0.2); P.r(0, 0, 1, 0.12, '#8d9296'); P.r(0, 0.12, 1, 0.014, SHADOW);
  P.g(0.1, 0.15, 0.8, 0.85, '#6c8a9c', '#2a3a45', GP); P.r(0.49, 0.15, 0.016, 0.85, '#2f3338'); P.r(0.1, 0.4, 0.8, 0.014, '#2f3338');
  if (k) for (let i = 0; i < 6; i++) P.r(0.14 + i * 0.12, 0.6 - (i % 2) * 0.06, 0.08, 0.2 + (i % 2) * 0.06, GOODS[0][i], FAB);
  P.r(0, 0.13, 0.1, 0.87, '#b5b0a5'); P.r(0.9, 0.13, 0.1, 0.87, '#b5b0a5'); P.r(0, 0.95, 1, 0.05, '#8c877c');
}, 2);

// ---------------------------------------------------------------- tower curtain walls (bay 3 m × 3.7 m)
function curtain(P, k, v) {
  P.g(0, 0, 1, 1, v ? '#a9b4bd' : '#b3bcc4', v ? '#8e99a3' : '#98a2ab', GP);
  if (v) P.r(0.03, 0.02, 0.94, 0.25, '#d9dcd8', FAB);
  if (k === 0) {
    P.r(0, 0.78, 1, 0.22, '#6e7881', 0.25); P.r(0, 0.78, 1, 0.012, '#4c545c'); P.r(0, 0.988, 1, 0.012, '#4c545c');
    P.r(0, 0, 0.014, 1, '#565e66'); P.r(0.5, 0, 0.01, 0.78, '#666e76');
    P.g(0.02, 0.02, 0.46, 0.2, 'rgba(255,255,255,0.22)', 'rgba(255,255,255,0)');
  } else if (k === 1) {
    P.r(0, 0, 0.09, 1, '#e9ebed'); P.r(0.09, 0, 0.02, 1, 'rgba(0,0,0,0.3)'); P.r(0.5, 0, 0.05, 1, '#dfe2e4'); P.r(0.55, 0, 0.015, 1, 'rgba(0,0,0,0.25)');
    P.r(0.09, 0.9, 0.91, 0.1, '#6d757d', 0.2); P.r(0.5, 0.9, 0.05, 0.1, '#dfe2e4'); P.r(0, 0.9, 0.09, 0.1, '#e9ebed');
  } else {
    P.r(0, 0.62, 1, 0.38, '#e3e5e6'); P.r(0, 0.62, 1, 0.02, 'rgba(0,0,0,0.3)'); P.r(0, 0.975, 1, 0.025, 'rgba(0,0,0,0.25)');
    P.r(0, 0, 0.012, 0.62, '#4a5158'); P.r(0.333, 0, 0.012, 0.62, '#4a5158'); P.r(0.666, 0, 0.012, 0.62, '#4a5158');
    P.g(0, 0, 1, 0.1, 'rgba(0,0,0,0.3)', 'rgba(0,0,0,0)');
  }
}
def('CW_A', 3, (P, k) => curtain(P, 0, k), 2);
def('CW_B', 3, (P, k) => curtain(P, 1, k), 2);
def('CW_C', 3, (P, k) => curtain(P, 2, k), 2);
def('CW_G', 6, (P) => { // double-height lobby
  P.clear('#3a3e43'); P.r(0, 0, 1, 0.1, '#d9dcde'); P.r(0, 0.1, 1, 0.015, 'rgba(0,0,0,0.4)');
  P.g(0.06, 0.13, 0.88, 0.87, '#8fa9b8', '#33444f', GP);
  for (let i = 1; i < 4; i++) P.r(0.06 + i * 0.22 - 0.006, 0.13, 0.012, 0.87, '#2f3338');
  P.r(0.06, 0.55, 0.88, 0.012, '#2f3338'); P.g(0.1, 0.6, 0.8, 0.4, 'rgba(255,214,150,0.4)', 'rgba(255,214,150,0.08)');
  P.r(0, 0.11, 0.06, 0.89, '#c9cccf'); P.r(0.94, 0.11, 0.06, 0.89, '#c9cccf'); P.r(0, 0.965, 1, 0.035, '#55595e');
});

// ---------------------------------------------------------------- hotels (bay 3.6 m)
def('HOTEL', 3.6, (P, k) => {
  wall(P, '#f1ede6', 0.15, 0.12); P.r(0, 0.955, 1, 0.045, '#dcd7cc'); P.r(0, 0, 1, 0.07, '#e4dfd4'); P.r(0, 0.07, 1, 0.014, SHADOW);
  P.r(0.06, 0.12, 0.88, 0.835, '#f8f6f0'); P.g(0.08, 0.14, 0.84, 0.815, '#4d6a80', '#213140', GP);
  P.r(0.08, 0.14, k ? 0.36 : 0.2, 0.815, '#e9e0c8', FAB); P.r(0.36, 0.14, 0.018, 0.815, '#f8f6f0'); P.r(0.64, 0.14, 0.018, 0.815, '#f8f6f0');
  P.r(0.72, 0.14, 0.2, 0.815, k ? '#cdb48c' : '#d6ccb2', FAB); P.g(0.08, 0.14, 0.84, 0.06, 'rgba(0,0,0,0.45)', 'rgba(0,0,0,0)');
  P.r(0, 0, 0.03, 1, '#e4dfd4'); P.r(0.03, 0, 0.008, 1, SOFT);
}, 2);
def('HOTEL_G', 3.6, (P) => {
  wall(P, '#e6e0d4', 0.15, 0.12); P.r(0, 0, 1, 0.1, '#cfc8b8'); P.r(0, 0.1, 1, 0.016, SHADOW);
  P.g(0.12, 0.14, 0.76, 0.86, '#6a8798', '#2a3b47', GP); P.r(0.49, 0.14, 0.02, 0.86, '#c9b37a'); P.r(0.12, 0.14, 0.76, 0.02, '#c9b37a'); P.r(0.12, 0.42, 0.76, 0.014, '#c9b37a');
  P.g(0.16, 0.5, 0.3, 0.5, 'rgba(255,220,150,0.35)', 'rgba(255,220,150,0.05)');
  P.r(0, 0.12, 0.12, 0.88, '#ded7c8'); P.r(0.88, 0.12, 0.12, 0.88, '#ded7c8'); P.r(0.115, 0.12, 0.008, 0.88, SHADOW);
  P.r(0, 0.95, 1, 0.05, '#a8a294');
});

// ---------------------------------------------------------------- villas (bay 3.6 m)
def('VILLA_W', 3.6, (P, k) => {
  wall(P, '#f3f0ea', 0.16, 0.14); P.r(0, 0.985, 1, 0.015, SOFT);
  resWin(P, 0.24, 0.24, 0.52, 0.52, { mv: 2, curtain: '#e9e2d0', frame: '#fbfaf6', glass: GP, box: false });
  const c = k ? '#3c5a4a' : '#8a6a44', d = k ? '#24392e' : '#62492c';
  P.r(0.1, 0.23, 0.12, 0.54, c, SHUT); P.r(0.78, 0.23, 0.12, 0.54, c, SHUT);
  for (let yy = 0.25; yy < 0.76; yy += 0.026) { P.r(0.11, yy, 0.1, 0.009, d, SHUT); P.r(0.79, yy, 0.1, 0.009, d, SHUT); }
}, 2);
def('VILLA_G', 3.6, (P) => {
  wall(P, '#f3f0ea', 0.16, 0.14); P.r(0, 0.9, 1, 0.1, '#c9bfa8'); P.r(0, 0.9, 1, 0.012, SOFT);
  P.r(0.17, 0.17, 0.66, 0.73, '#fbfaf6'); P.g(0.2, 0.2, 0.6, 0.7, '#56707f', '#25343f', GP);
  P.r(0.39, 0.2, 0.02, 0.7, '#fbfaf6'); P.r(0.59, 0.2, 0.02, 0.7, '#fbfaf6'); P.r(0.2, 0.2, 0.18, 0.7, '#e6dfcc', FAB);
  P.g(0.2, 0.2, 0.6, 0.05, 'rgba(0,0,0,0.4)', 'rgba(0,0,0,0)');
});

function ribs(P) {
  if (P.photo) { P.clear('#e9ebec'); return; }
  const n = 24;
  for (let i = 0; i < n; i++) { P.g(i / n, 0, 0.5 / n, 1, '#b4b8bb', '#eff1f2', 0, true); P.g((i + 0.5) / n, 0, 0.5 / n, 1, '#eff1f2', '#a6aaad', 0, true); }
}
// ---------------------------------------------------------------- industry: one cell = bay × whole wall height
def('WH', 6, (P) => { // corrugated wall with a clerestory strip
  ribs(P);
  P.r(0.06, 0.12, 0.88, 0.13, '#4a4f54'); P.g(0.07, 0.13, 0.86, 0.11, '#9fb6c2', '#6f8794', GP);
  for (let i = 1; i < 6; i++) P.r(0.07 + (i * 0.86) / 6 - 0.004, 0.13, 0.008, 0.11, '#4a4f54');
  P.r(0, 0.5, 1, 0.006, 'rgba(0,0,0,0.25)'); P.r(0, 0.86, 1, 0.14, '#9a968c'); P.r(0, 0.86, 1, 0.01, 'rgba(0,0,0,0.3)');
  for (let i = 0; i < 6 && !P.photo; i++) P.g(P.rnd(), 0.26 + P.rnd() * 0.2, 0.01 + P.rnd() * 0.012, 0.2 + P.rnd() * 0.25, 'rgba(110,58,26,0.4)', 'rgba(110,58,26,0)');
  P.r(0, 0, 0.012, 1, 'rgba(0,0,0,0.18)'); P.grain(0.2, 0.3);
});
def('WH_DOOR', 6, (P) => { // big sliding door
  ribs(P);
  P.r(0.1, 0.22, 0.8, 0.78, '#2f3338'); P.r(0.12, 0.25, 0.76, 0.75, '#46627a');
  for (let i = 0; i < 12; i++) P.r(0.12 + i * 0.0633, 0.25, 0.008, 0.75, '#33485a');
  P.r(0.495, 0.25, 0.012, 0.75, '#22303c'); P.r(0.06, 0.2, 0.88, 0.03, '#2f3338');
  for (let i = 0; i < 10; i++) P.poly([0.12 + i * 0.076, 0.93, 0.158 + i * 0.076, 0.93, 0.196 + i * 0.076, 1, 0.158 + i * 0.076, 1], i & 1 ? '#16181c' : '#f2c21a');
  P.r(0.8, 0.5, 0.03, 0.12, '#c8102e', 0.7); P.grain(0.2, 0.3);
});
/** Brick factory bay: tall steel window under a segmental arch, whole wall height. */
def('FACT', 5, (P, k) => {
  brick(P); P.r(0, 0, 1, 0.05, '#cfc6b2'); P.r(0, 0.9, 1, 0.1, '#8f8a80');
  P.r(0.18, 0.14, 0.64, 0.6, '#d8cfbc'); P.arch(0.21, 0.12, 0.58, 0.6, '#3c4146'); P.g(0.23, 0.18, 0.54, 0.52, '#7f98a6', '#42545f', GP);
  for (let i = 1; i < 6; i++) P.r(0.23 + (i * 0.54) / 6 - 0.004, 0.18, 0.008, 0.52, '#3c4146');
  for (let j = 1; j < 6; j++) P.r(0.23, 0.18 + (j * 0.52) / 6, 0.54, 0.006, '#3c4146');
  if (k) for (let i = 0; i < 5; i++) P.r(0.23 + P.rnd() * 0.48, 0.2 + P.rnd() * 0.45, 0.06, 0.085, '#2a2e31', 0);
}, 2);
/** Sawtooth roof glazing (north lights). */
def('SAW', 3, (P) => {
  P.clear('#4a4f54'); P.g(0.03, 0.06, 0.94, 0.86, '#a9bcc6', '#6f8794', GP);
  for (let i = 1; i < 6; i++) P.r(0.03 + (i * 0.94) / 6 - 0.005, 0.06, 0.01, 0.86, '#4a4f54');
  P.r(0.03, 0.48, 0.94, 0.012, '#4a4f54'); for (let i = 0; i < 4; i++) P.g(P.rnd(), 0.06, 0.03, 0.4, 'rgba(40,40,30,0.3)', 'rgba(40,40,30,0)');
});
def('WS', 4.5, (P, k) => { // workshop wall: rendered plinth, steel-framed window
  wall(P, '#e4dfd4', 0.32, 0.3);
  P.r(0.14, 0.2, 0.72, 0.36, '#3c4146'); P.g(0.155, 0.215, 0.69, 0.33, '#7f98a6', '#42545f', GP);
  for (let i = 1; i < 5; i++) P.r(0.155 + (i * 0.69) / 5 - 0.005, 0.215, 0.01, 0.33, '#3c4146');
  P.r(0.155, 0.37, 0.69, 0.01, '#3c4146'); P.r(0.293, 0.215, 0.138, 0.155, k ? '#2c3134' : '#aebcc4', GP);
  P.r(0.12, 0.565, 0.76, 0.02, '#bdb7aa'); P.r(0.12, 0.585, 0.76, 0.012, SHADOW);
  P.r(0, 0.8, 1, 0.2, '#8f8b82'); P.r(0, 0.8, 1, 0.012, 'rgba(0,0,0,0.3)');
  P.g(0.3, 0.6, 0.05, 0.2, 'rgba(60,50,40,0.3)', 'rgba(60,50,40,0)'); P.r(0, 0, 1, 0.05, '#c9c3b6'); P.r(0, 0.05, 1, 0.012, SHADOW);
  if (k) acUnit(P, 0.66, 0.62, 1);
}, 2);
def('ROLL', 4.5, (P) => { // roll-up door bay
  wall(P, '#e4dfd4', 0.32, 0.3); P.r(0, 0, 1, 0.05, '#c9c3b6');
  P.r(0.08, 0.24, 0.84, 0.76, '#33373c'); P.r(0.1, 0.2, 0.8, 0.07, '#4a4f55');
  P.g(0.11, 0.27, 0.78, 0.73, '#566a78', '#3f505c');
  for (let y = 0.275; y < 0.99; y += 0.033) { P.r(0.11, y, 0.78, 0.007, 'rgba(0,0,0,0.35)'); P.r(0.11, y + 0.007, 0.78, 0.006, 'rgba(255,255,255,0.14)'); }
  for (let i = 0; i < 4; i++) P.r(0.2 + i * 0.17, 0.44, 0.1, 0.06, '#8fa5b0', GP);
  P.r(0.11, 0.95, 0.78, 0.05, '#e0b81c'); for (let i = 0; i < 8; i++) P.poly([0.11 + i * 0.1, 0.95, 0.16 + i * 0.1, 0.95, 0.2 + i * 0.1, 1, 0.15 + i * 0.1, 1], '#17191c');
  P.r(0, 0.86, 0.08, 0.14, '#8f8b82'); P.r(0.92, 0.86, 0.08, 0.14, '#8f8b82');
});

// ---------------------------------------------------------------- civic (bay 4 m)
def('CIV_W', 4, (P) => {
  TILE_STONE(P); P.r(0, 0.955, 1, 0.045, '#d6cebc'); P.r(0, 0.985, 1, 0.015, SHADOW);
  P.r(0.27, 0.12, 0.46, 0.07, '#d9d1bf'); P.r(0.27, 0.19, 0.46, 0.012, SHADOW);
  win(P, 0.32, 0.22, 0.36, 0.56, { mv: 1, mh: 2, frame: '#f4f0e6', g0: '#4e6676', g1: '#22303a', blind: 0.2 });
  P.r(0, 0, 0.07, 1, '#ded6c4'); P.r(0.07, 0, 0.01, 1, SOFT);
});
def('CIV_G', 4, (P) => {
  TILE_STONE(P); P.r(0, 0, 1, 0.06, '#d6cebc'); P.r(0, 0.06, 1, 0.012, SHADOW);
  P.arch(0.24, 0.16, 0.52, 0.66, '#d9d1bf'); P.arch(0.28, 0.2, 0.44, 0.6, '#31434f', GP);
  P.r(0.49, 0.2, 0.02, 0.6, '#f4f0e6'); P.r(0.28, 0.5, 0.44, 0.016, '#f4f0e6');
  P.r(0, 0.86, 1, 0.14, '#b9b19f'); P.r(0, 0.86, 1, 0.012, SHADOW);
});
def('CIV_D', 4, (P) => {
  TILE_STONE(P); P.r(0, 0, 1, 0.06, '#d6cebc');
  P.r(0.14, 0.1, 0.72, 0.9, '#d9d1bf'); P.g(0.2, 0.16, 0.6, 0.84, '#7e9aaa', '#2c3c47', GP);
  P.r(0.2, 0.36, 0.6, 0.02, '#2f3338'); P.r(0.49, 0.36, 0.02, 0.64, '#2f3338'); P.r(0.34, 0.36, 0.012, 0.64, '#2f3338'); P.r(0.65, 0.36, 0.012, 0.64, '#2f3338');
  P.g(0.22, 0.5, 0.56, 0.5, 'rgba(255,225,170,0.4)', 'rgba(255,225,170,0.1)'); P.r(0, 0.96, 1, 0.04, '#a8a08e');
});
function TILE_STONE(P) { if (P.photo) P.clear('#ebe5d8'); else stoneWall(P, 6); }

// ---------------------------------------------------------------- variety pass (wave 3): cladding, construction sites
/** Large-format ceramic / composite facade panels (light neutral: takes the building tint), open joints. bw = 2.4 m. */
def('CERAMIC', 2.4, (P, k) => {
  P.clear(k ? '#e9e7e2' : '#f1efe9'); if (!P.photo) P.grain(0.12, 0.1);
  const n = k ? 3 : 2;
  for (let i = 0; i < n; i++) { P.r(0, i / n, 1, 0.012, 'rgba(40,40,40,0.55)'); P.g(0, i / n + 0.012, 1, 0.05, 'rgba(255,255,255,0.25)', 'rgba(255,255,255,0)'); }
  P.r(0, 0, 0.012, 1, 'rgba(40,40,40,0.55)'); P.r(0.5, 0, 0.008, 1, 'rgba(40,40,40,0.35)');
  for (let i = 0; i < 3; i++) P.r(P.rnd() * 0.9, P.rnd() * 0.9, 0.1, 0.1, `rgba(${P.rnd() < 0.5 ? '255,255,255' : '90,90,90'},0.06)`);
}, 2);
/** 1960s–70s mosaic tile bands (small square tesserae, two tones). bw = 1.2 m. */
def('MOSAIC', 1.2, (P, k) => {
  const pal = [['#f3efe6', '#d9d2c4', '#c7bfae'], ['#e8e4da', '#cdd5d9', '#b4bec4']][k];
  P.clear('#a39d92');
  const n = 16;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const r = P.rnd(); P.r(i / n + 0.004, j / n + 0.004, 1 / n - 0.008, 1 / n - 0.008, pal[r < 0.6 ? 0 : r < 0.88 ? 1 : 2]); }
}, 2);
/** Construction-site hoarding (6 m panels): printed fictional development boards and warning text (Turkish). */
def('HOARD', 6, (P, k) => {
  P.clear(k ? '#1d4f7a' : '#e9e6de');
  P.r(0, 0, 1, 0.05, '#2a2c2e'); P.r(0, 0.95, 1, 0.05, '#2a2c2e');
  for (let i = 0; i < 4; i++) P.r(i / 4, 0, 0.006, 1, 'rgba(0,0,0,0.35)');
  if (k) {
    P.g(0.04, 0.12, 0.42, 0.62, '#9cc4dc', '#e8f1f4'); P.r(0.08, 0.36, 0.12, 0.38, '#f4f1ea'); P.r(0.22, 0.26, 0.1, 0.48, '#e2ddd2'); P.r(0.34, 0.42, 0.09, 0.32, '#f4f1ea');
    for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) { P.r(0.095 + j * 0.03, 0.4 + i * 0.055, 0.018, 0.03, '#5e7d92'); P.r(0.235 + j * 0.025, 0.3 + i * 0.07, 0.014, 0.03, '#5e7d92'); }
    P.text('YAKAMOZ', 0.73, 0.32, 0.46, 0.2, '#ffffff'); P.text('KONUTLARI', 0.73, 0.52, 0.46, 0.13, '#f2c14e');
    P.text('SATIŞ OFİSİ AÇILDI', 0.73, 0.72, 0.46, 0.07, '#ffffff', 0, '600');
  } else {
    for (let i = 0; i < 10; i++) P.poly([i / 10, 0.05, i / 10 + 0.05, 0.05, i / 10, 0.15], '#e0b020');
    P.text('DİKKAT! İNŞAAT ALANI', 0.5, 0.42, 0.86, 0.17, '#b3261e');
    P.text('GİRMEK YASAKTIR', 0.5, 0.66, 0.6, 0.11, '#2a2c2e');
    for (let i = 0; i < 10; i++) P.poly([i / 10, 0.95, i / 10 + 0.05, 0.95, i / 10, 0.85], '#e0b020');
  }
  P.grain(0.12, 0.15);
}, 2);
/** Scaffold netting over a facade (green / blue mesh, scaffold tubes, boards). One bay × one floor (bw 3 m). */
def('NET', 3, (P, k) => {
  const c0 = k ? '#3f6f9a' : '#4f7d4a', c1 = k ? '#2c5478' : '#3a6136';
  P.g(0, 0, 1, 1, c0, c1);
  for (let i = 0; i < 24; i++) P.r(i / 24, 0, 0.004, 1, 'rgba(255,255,255,0.08)');
  for (let i = 0; i < 24; i++) P.r(0, i / 24, 1, 0.004, 'rgba(255,255,255,0.06)');
  P.r(0, 0, 1, 0.035, '#9aa0a4'); P.r(0, 0.5, 1, 0.025, 'rgba(160,165,170,0.7)'); P.r(0.02, 0, 0.03, 1, '#9aa0a4');
  for (let i = 0; i < 3; i++) P.g(P.rnd(), 0.1, 0.05, 0.8, 'rgba(0,0,0,0.12)', 'rgba(0,0,0,0)');
  P.r(0.3, 0.86, 0.4, 0.06, 'rgba(255,255,255,0.12)');
}, 2);
/** Lattice steel (tower-crane mast / jib): yellow chords + diagonals over dark sky-coloured gaps. */
def('LATTICE', 1.6, (P) => {
  P.clear('#55606a');
  P.r(0, 0, 0.12, 1, '#e3b21b'); P.r(0.88, 0, 0.12, 1, '#e3b21b'); P.r(0, 0, 1, 0.08, '#d9a816'); P.r(0, 0.5, 1, 0.06, '#d9a816');
  const S = P.S, c = P.ctx; c.save(); c.strokeStyle = '#e3b21b'; c.lineWidth = S * 0.06;
  c.beginPath(); c.moveTo(0, 0); c.lineTo(S, S * 0.5); c.lineTo(0, S); c.stroke(); c.restore();
});
/** Concrete skeleton seen from afar: slab edges, columns, dark open floors (one bay × one floor, bw 4 m). */
def('SKEL', 4, (P) => {
  P.clear('#2b2e31'); P.g(0, 0.1, 1, 0.9, '#3a3d40', '#1e2023');
  P.r(0, 0.82, 1, 0.18, '#b9b5ac'); P.r(0, 0.8, 1, 0.02, 'rgba(0,0,0,0.4)');
  P.r(0, 0, 0.12, 0.82, '#a9a59c'); P.r(0.56, 0, 0.1, 0.82, '#a9a59c');
  P.r(0.2, 0.6, 0.25, 0.2, '#6f6a60'); P.grain(0.3, 0.3);
});

// ---------------------------------------------------------------- signs
function strip(list, bucket, start) {       // four 4:1 signs per layer
  for (let i = 0; i < list.length; i += 4) {
    const layer = PAINTERS.length, group = list.slice(i, i + 4);
    group.forEach((_, k) => bucket[start + i + k] = { layer, v0: 1 - (k + 1) / 4, v1: 1 - k / 4, aspect: 4 });
    PAINTERS.push((P) => { P.clear('#101114'); group.forEach(([t, bg, fg], k) => signRow(P, k / 4, 0.25, [t], bg, fg)); });
  }
}
strip(SHOP_NAMES, SIGNS.shop, 0);
strip(WORK_NAMES.concat([EMERGENCY]), SIGNS.work, 0);
SIGNS.emergency = SIGNS.work.pop();
{ // two 2:1 signs per layer
  const big = ROOF_NAMES.map((r, i) => ({ key: i, lines: r[0].split(' '), bg: r[1], fg: r[2], accent: null, roof: true }))
    .concat(Object.keys(POI_SIGNS).map((k) => ({ key: k, lines: POI_SIGNS[k][0], bg: POI_SIGNS[k][1], fg: POI_SIGNS[k][2], accent: POI_SIGNS[k][3] })));
  for (let i = 0; i < big.length; i += 2) {
    const layer = PAINTERS.length, group = big.slice(i, i + 2);
    group.forEach((s, k) => { const e = { layer, v0: 1 - (k + 1) / 2, v1: 1 - k / 2, aspect: 2 }; if (s.roof) SIGNS.roof[s.key] = e; else SIGNS.poi[s.key] = e; });
    PAINTERS.push((P) => { P.clear('#101114'); group.forEach((s, k) => signRow(P, k / 2, 0.5, s.lines, s.bg, s.fg, s.accent)); });
  }
}

export const LAYER_COUNT = PAINTERS.length;

/** Paints every tile and packs them into one mip-mapped RGBA texture array. */
export function createFacadeTexture(size = 256, photo = false) {
  const S = size, P = makePainter(S, photo), row = S * 4;
  const data = new Uint8Array(S * S * 4 * LAYER_COUNT);
  for (let l = 0; l < LAYER_COUNT; l++) {
    P.ctx.globalAlpha = 1; P.clear('#808080', 0);
    PAINTERS[l](P);
    const c = P.ctx.getImageData(0, 0, S, S).data, m = P.mctx.getImageData(0, 0, S, S).data, base = l * S * S * 4;
    for (let y = 0; y < S; y++) {                       // flip: canvas top row → v = 1
      const src = (S - 1 - y) * row, dst = base + y * row;
      for (let x = 0; x < row; x += 4) { data[dst + x] = c[src + x]; data[dst + x + 1] = c[src + x + 1]; data[dst + x + 2] = c[src + x + 2]; data[dst + x + 3] = m[src + x]; }
    }
  }
  const tex = new THREE.DataArrayTexture(data, S, S, LAYER_COUNT);
  tex.format = THREE.RGBAFormat; tex.type = THREE.UnsignedByteType; tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true; tex.needsUpdate = true;
  return tex;
}

// ---------------------------------------------------------------- photographic surfaces (Poly Haven sets from game.assets)
// Moody pass: weathered facade sets (facade_*, tools/fetch-assets.py) with the older generic slots as fallback
// (SLOT_FALLBACK); slot 7 = ashlar stone (Pera ground floors, civic), slot 8 = timber clapboard (Ottoman houses).
export const SLOTS = ['facade_plaster', 'facade_old', 'facade_brick', 'roof_tiles', 'metal_corrugated', 'concrete_wall', 'concrete', 'facade_stone', 'facade_wood'];
export const SLOT_FALLBACK = { facade_plaster: 'plaster', facade_old: 'plaster_old', facade_brick: 'brick', facade_stone: 'concrete_wall', facade_wood: 'plaster' };
export const SLOT_SIZE = [3.2, 4.5, 1.7, 2.6, 3, 1.8, 4, 3.2, 2.2];
/** Linear max-channel level each slot is normalised to, how much of its own contrast it keeps, and its saturation. */
const SLOT_LEVEL = [0.95, 0.9, 0.36, 0.34, 0.95, 0.95, 0.95, 0.9, 0.92];
const SLOT_CONTRAST = [1.5, 0.42, 0.85, 1.1, 0.9, 0.6, 0.7, 0.9, 0.75];
const SLOT_SAT = [0.6, 0.55, 0.72, 0.78, 1, 1, 1, 0.35, 0.25];
const SLOT_BUMP = [1.1, 0.8, 0.9, 1, 1, 0.8, 0.7, 1.0, 1.2];

/** sets[i] = { albedo, normal, arm } THREE textures (loaded images) in SLOTS order. */
export function createSurfaceArrays(sets, size = 512) {
  const S = size, n = sets.length, px = S * S;
  const cv = document.createElement('canvas'); cv.width = cv.height = S;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  const read = (tex) => { ctx.drawImage(tex.image, 0, 0, S, S); return ctx.getImageData(0, 0, S, S).data; };
  const toLin = new Float32Array(256), toS = new Uint8Array(4097);
  for (let i = 0; i < 256; i++) { const c = i / 255; toLin[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
  for (let i = 0; i <= 4096; i++) { const c = i / 4096; toS[i] = Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055)); }
  const A = new Uint8Array(px * 4 * n), N = new Uint8Array(px * 4 * n);
  for (let l = 0; l < n; l++) {
    const base = l * px * 4, set = sets[l];
    const al = read(set.albedo);
    let ar = 0, ag = 0, ab = 0;
    for (let i = 0; i < px * 4; i += 16) { ar += toLin[al[i]]; ag += toLin[al[i + 1]]; ab += toLin[al[i + 2]]; }
    const k = 4 / px; ar *= k; ag *= k; ab *= k;
    const gain = (SLOT_LEVEL[l] ?? 0.95) / Math.max(ar, ag, ab, 1e-4), ct = SLOT_CONTRAST[l] ?? 1, sat = SLOT_SAT[l] ?? 1;
    for (let i = 0; i < px * 4; i += 4) {
      let r = (ar + (toLin[al[i]] - ar) * ct) * gain, g = (ag + (toLin[al[i + 1]] - ag) * ct) * gain, b = (ab + (toLin[al[i + 2]] - ab) * ct) * gain;
      if (sat !== 1) { const y = r * 0.2126 + g * 0.7152 + b * 0.0722; r = y + (r - y) * sat; g = y + (g - y) * sat; b = y + (b - y) * sat; }
      A[base + i] = toS[r <= 0 ? 0 : r >= 1 ? 4096 : (r * 4096) | 0]; A[base + i + 1] = toS[g <= 0 ? 0 : g >= 1 ? 4096 : (g * 4096) | 0]; A[base + i + 2] = toS[b <= 0 ? 0 : b >= 1 ? 4096 : (b * 4096) | 0];
      A[base + i + 3] = 215;
    }
    if (set.arm) { const arm = read(set.arm); for (let i = 0; i < px * 4; i += 4) A[base + i + 3] = arm[i + 1]; }
    if (set.normal) {
      const nm = read(set.normal), bump = SLOT_BUMP[l] ?? 1;
      for (let i = 0; i < px * 4; i += 4) {
        const x = (nm[i] - 127.5) * bump, y = (nm[i + 1] - 127.5) * bump, z = nm[i + 2] - 127.5, k2 = 127.5 / Math.hypot(x, y, z);
        N[base + i] = 127.5 + x * k2; N[base + i + 1] = 127.5 + y * k2; N[base + i + 2] = 127.5 + z * k2; N[base + i + 3] = 255;
      }
    }
    else for (let i = 0; i < px * 4; i += 4) { N[base + i] = N[base + i + 1] = 128; N[base + i + 2] = 255; N[base + i + 3] = 255; }
  }
  const mk = (data, srgb) => {
    const t = new THREE.DataArrayTexture(data, S, S, n);
    t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = true; t.needsUpdate = true;
    return t;
  };
  return { albedo: mk(A, true), normal: mk(N, false) };
}
