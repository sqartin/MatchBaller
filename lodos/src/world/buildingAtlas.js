// Building facade atlas: every tile is one layer of a single RGBA texture array (hardware repeat per layer, clean mips,
// no atlas bleeding). RGB = albedo (sRGB); A = glass / emissive mask (windows light up at night, signs glow).
// Facade tiles are ONE BAY × ONE FLOOR and are repeated in the shader, so windows always align with floor counts.
// Light neutral pixels take the per-building vertex tint; dark or saturated pixels (shutters, frames, glass) keep their colour.
//
// API: TILES.<NAME> = { layer, bw }   bw = nominal bay width (facade tiles) or tile size in metres (surface tiles)
//      SIGNS.shop[i] | .work[i] | .roof[i] | .poi[name] = { layer, v0, v1, aspect }   (u spans 0..1)
//      LAYER_COUNT, createFacadeTexture(size = 256, photo = false) → THREE.DataArrayTexture
//        photo = true paints flat wall areas (no procedural grain / ribs): the photographic surface arrays supply the material.
//      SLOTS / SLOT_SIZE: photographic surface slots (game.assets texture slots) and their real-world tile size in metres
//      createSurfaceArrays(sets, size) → { albedo (rgb sRGB, a = roughness), normal } texture arrays, exposure-normalised
//        so a per-building tint multiplies a ~white material (brick / clay tiles keep their own colour).
import * as THREE from 'three';

export const TILES = {};
export const SIGNS = { shop: [], work: [], roof: [], poi: {} };
const PAINTERS = [];
const def = (name, bw, paint) => { TILES[name] = { layer: PAINTERS.length, bw }; PAINTERS.push(paint); };

const SHOP_NAMES = [
  ['BAKKAL YILDIZ', '#b3261e', '#fff4d6'], ['KIYI KAHVESİ', '#3b2a1e', '#f2c14e'], ['LODOS FIRINI', '#f3e3bf', '#7a2e12'], ['ŞİFA ECZANESİ', '#ffffff', '#c8102e'],
  ['BERBER CEMAL', '#1d3557', '#f1faee'], ['BALIKÇI NURİ', '#0f5c7a', '#e8f6ff'], ['TERZİ HATİCE', '#5b2a52', '#f7d9ee'], ['SİMİT SARAYI', '#c9861a', '#fff8e1'],
  ['MARTI ÇAY EVİ', '#20603d', '#f4f1de'], ['İMBAT MEYHANESİ', '#12263a', '#f4d35e'], ['MARTI KİTABEVİ', '#f4f1de', '#264653'], ['ZEYTİN LOKANTASI', '#3d5a2a', '#f6f0d8'],
  ['BEREKET MANAV', '#2f7d32', '#fffde7'], ['ALTIN KUYUMCU', '#141414', '#e9c46a'], ['İNCİ PASTANESİ', '#f7c6d0', '#6d213c'], ['GÜL TUHAFİYE', '#8e2f5c', '#ffe9f3'],
  ['KASAP EMİN', '#8b1e1e', '#ffffff'], ['PAPATYA ÇİÇEKÇİLİK', '#fff7d1', '#3a7d44'], ['DEMİR NALBUR', '#e07a1f', '#1b1b1b'], ['EGE DONDURMA', '#bfe9f5', '#b03a6b'],
  ['TEKEL BÜFE', '#f2d024', '#1a1a1a'], ['NAKIŞ HALI', '#7a1f2b', '#f0d9a8'], ['ZAMAN SAATÇİ', '#22333b', '#eae0d5'], ['ANI FOTOĞRAF', '#0b0b0b', '#ff5d73'],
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
  P.g(x, y, w, h, o.g0 || '#41586b', o.g1 || '#1c2731', 1);
  if (o.curtain) { P.r(x, y, w * 0.26, h, o.curtain, 1); P.r(x + w * 0.74, y, w * 0.26, h, o.curtain, 1); }
  if (o.blind) P.g(x, y, w, h * o.blind, '#e4decd', '#bdb6a4', 1);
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
    P.r(x + i * lw + lw * 0.2, y + h * 0.1, lw * 0.6, h * 0.3, o.glass ? '#2c3d4a' : col, o.glass ? 1 : 0);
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
def('STONE', 3, (P) => {
  wall(P, '#e7e0d0', 0.3, 0.3);
  const rows = 6;
  for (let r = 0; r < rows; r++) {
    P.r(0, r / rows, 1, 0.01, 'rgba(60,50,35,0.4)'); P.r(0, r / rows + 0.01, 1, 0.008, 'rgba(255,255,255,0.3)');
    for (let c = 0; c < 3; c++) { const x = (c + (r & 1) * 0.5) / 3; P.r(x, r / rows, 0.008, 1 / rows, 'rgba(60,50,35,0.35)'); if (P.rnd() < 0.4) P.r(x, r / rows, 1 / 3, 1 / rows, `rgba(90,70,40,${0.04 + P.rnd() * 0.07})`); }
  }
});
def('WHITE', 1, (P) => { P.clear('#ffffff', 1); });
def('DARK', 2, (P) => { wall(P, '#2a2d32', 0.3, 0.2); });
def('AWNING', 1, (P) => {
  const pairs = [['#b3261e', '#f4ead2'], ['#1f4e79', '#f4ead2'], ['#2f6b3a', '#f4ead2'], ['#c9861a', '#d99a2b']];
  pairs.forEach(([a, b], k) => { for (let i = 0; i < 8; i++) P.r(i / 8, k / 4, 1 / 8, 0.25, i & 1 ? b : a); P.g(0, k / 4, 1, 0.25, 'rgba(0,0,0,0)', 'rgba(0,0,0,0.25)'); });
  P.grain(0.15, 0.1);
});
def('SOLAR', 2, (P) => {
  P.clear('#c9ccd0'); P.g(0.03, 0.03, 0.94, 0.94, '#1d3a66', '#0e1d38');
  for (let i = 1; i < 6; i++) { P.r(i / 6 - 0.004, 0.03, 0.008, 0.94, '#5d7392'); P.r(0.03, i / 6 - 0.004, 0.94, 0.008, '#5d7392'); }
});
def('GLASSRAIL', 2, (P) => {
  P.g(0, 0, 1, 1, '#a9c4cf', '#86a5b3', 1); P.r(0, 0, 1, 0.07, '#d9dde0'); P.r(0, 0.94, 1, 0.06, '#c9cdd0');
  P.r(0, 0, 0.02, 1, '#d9dde0'); P.r(0.5, 0, 0.02, 1, '#d9dde0');
});
def('MECH', 3, (P) => {
  wall(P, '#b9bcbe', 0.25, 0.2);
  for (let y = 0.06; y < 0.94; y += 0.05) { P.g(0.04, y, 0.92, 0.034, '#8b9094', '#4a4e52'); }
  P.r(0, 0, 1, 0.03, '#d6d8da'); P.r(0, 0.97, 1, 0.03, '#8d9194'); P.r(0, 0, 0.03, 1, '#c6c8ca'); P.r(0.5, 0, 0.02, 1, '#c6c8ca');
});

// ---------------------------------------------------------------- old town (bay 3.2 m)
const OT_SH = [['#2f6b52', '#1f4a38'], ['#2f5f8f', '#1e3f61'], ['#7a4a2a', '#54311a']];
function otWindow(P, k) {
  wall(P); floorLine(P);
  const [sc, sd] = OT_SH[k];
  const x = 0.36, y = 0.2, w = 0.28, h = 0.5;
  P.r(x - 0.05, y - 0.07, w + 0.1, 0.045, '#e0d9ca'); P.r(x - 0.05, y - 0.025, w + 0.1, 0.01, SHADOW);
  win(P, x, y, w, h, { mv: 1, mh: k === 2 ? 2 : 1, curtain: k === 1 ? null : '#d9cfb8', blind: k === 1 ? 0.35 : 0, frame: k === 2 ? '#e8dcc6' : TRIM });
  if (k === 1) { shutter(P, x, y, w * 0.5, h, sc, sd); shutter(P, x + w * 0.5, y + h * 0.42, w * 0.5, h * 0.58, sc, sd); }
  else { shutter(P, x - 0.17, y - 0.01, 0.15, h + 0.02, sc, sd); shutter(P, x + w + 0.02, y - 0.01, 0.15, h + 0.02, sc, sd); }
  if (k === 0) { // iron juliet balcony
    P.r(x - 0.2, y + h + 0.03, w + 0.4, 0.03, '#cfc8b8'); P.r(x - 0.2, y + h + 0.06, w + 0.4, 0.014, SHADOW);
    P.r(x - 0.19, y + h - 0.2, w + 0.38, 0.012, '#22252a');
    for (let i = 0; i <= 14; i++) P.r(x - 0.19 + (i * (w + 0.37)) / 14, y + h - 0.2, 0.007, 0.23, '#22252a');
  } else if (k === 2) { // flower box
    P.r(x - 0.03, y + h + 0.01, w + 0.06, 0.05, '#7a4a2a');
    for (let i = 0; i < 9; i++) P.disc(x + (i * w) / 8, y + h + 0.005, 0.022, i % 3 ? '#3f7d3a' : '#d6336c');
  }
  P.g(0, 0.72, 1, 0.24, 'rgba(60,40,20,0)', 'rgba(60,40,20,0.07)');
}
def('OT_A', 3.2, (P) => otWindow(P, 0));
def('OT_B', 3.2, (P) => otWindow(P, 1));
def('OT_C', 3.2, (P) => otWindow(P, 2));
function shopFront(P, k) {
  wall(P); floorLine(P, '#d6cfbf');
  const wood = k ? '#3d5a4c' : '#6b4226', woodD = k ? '#27392f' : '#472a16';
  P.r(0.05, 0.06, 0.9, 0.17, 'rgba(40,30,20,0.10)');                     // sign zone (a board is placed here in 3D)
  P.r(0.04, 0.25, 0.92, 0.75, wood); P.r(0.04, 0.25, 0.92, 0.02, woodD);
  if (k === 0) {
    P.g(0.08, 0.3, 0.5, 0.52, '#51697a', '#22303b', 1); P.r(0.08, 0.3, 0.5, 0.1, '#c9b68a', 1);
    for (let i = 0; i < 5; i++) P.r(0.11 + i * 0.095, 0.66 - (i % 2) * 0.05, 0.06, 0.16 + (i % 2) * 0.05, ['#d9a441', '#b8433a', '#e9dcc0', '#5a8a6a', '#c97b3a'][i], 1);
    P.r(0.32, 0.3, 0.012, 0.52, wood);
    P.r(0.08, 0.82, 0.5, 0.18, woodD); P.r(0.1, 0.85, 0.46, 0.11, wood);
    P.g(0.66, 0.3, 0.24, 0.7, '#465c6b', '#1f2b35', 1); P.r(0.66, 0.3, 0.24, 0.02, woodD); P.r(0.64, 0.3, 0.022, 0.7, woodD); P.r(0.9, 0.3, 0.022, 0.7, woodD);
    P.r(0.66, 0.62, 0.24, 0.015, woodD); P.r(0.7, 0.64, 0.012, 0.07, '#c9a23a');
  } else {
    P.arch(0.09, 0.3, 0.36, 0.7, '#22303b', 1); P.arch(0.11, 0.32, 0.32, 0.5, '#4b6272', 1); P.r(0.09, 0.82, 0.36, 0.18, woodD); P.r(0.265, 0.34, 0.012, 0.5, wood);
    P.arch(0.56, 0.3, 0.34, 0.7, '#1f2b35', 1); P.arch(0.58, 0.32, 0.3, 0.68, '#41586b', 1); P.r(0.725, 0.34, 0.012, 0.66, wood); P.r(0.56, 0.6, 0.34, 0.014, wood);
    for (let i = 0; i < 4; i++) P.r(0.13 + i * 0.075, 0.68 - (i % 2) * 0.04, 0.05, 0.13, ['#e9dcc0', '#b8433a', '#d9a441', '#6a8fb0'][i], 1);
  }
  P.r(0, 0.955, 1, 0.045, '#8f8878'); P.g(0.04, 0.25, 0.92, 0.07, 'rgba(0,0,0,0.35)', 'rgba(0,0,0,0)');
}
def('OT_SHOP_A', 3.2, (P) => shopFront(P, 0));
def('OT_SHOP_B', 3.2, (P) => shopFront(P, 1));
def('OT_DOOR', 3.2, (P) => {
  wall(P); floorLine(P, '#d6cfbf');
  P.r(0.27, 0.17, 0.46, 0.83, '#d9d1c0'); P.arch(0.31, 0.2, 0.38, 0.8, '#3a2616');
  P.arch(0.34, 0.23, 0.32, 0.2, '#32434f', 1); P.r(0.31, 0.42, 0.38, 0.02, '#d9d1c0');
  door(P, 0.33, 0.44, 0.34, 0.56, '#5d3a1e', '#3f2611', { frame: '#3a2616' });
  win(P, 0.07, 0.36, 0.13, 0.26, { mh: 1, sill: true }); for (let i = 0; i < 4; i++) P.r(0.075 + i * 0.04, 0.36, 0.008, 0.26, '#22252a');
  win(P, 0.8, 0.36, 0.13, 0.26, { mh: 1, sill: true }); for (let i = 0; i < 4; i++) P.r(0.805 + i * 0.04, 0.36, 0.008, 0.26, '#22252a');
  P.r(0, 0.94, 1, 0.06, '#b9b2a2'); P.r(0.27, 0.96, 0.46, 0.04, '#a39c8c');
});
def('OT_GWIN', 3.2, (P) => {
  wall(P); floorLine(P, '#d6cfbf');
  win(P, 0.33, 0.3, 0.34, 0.42, { mv: 1, mh: 1, curtain: '#cfc6ae' });
  for (let i = 0; i <= 8; i++) P.r(0.33 + i * 0.0415, 0.3, 0.008, 0.42, '#22252a'); P.r(0.33, 0.5, 0.34, 0.01, '#22252a');
  P.r(0, 0.86, 1, 0.14, '#cfc8b8'); P.r(0, 0.86, 1, 0.012, SOFT);
});

// ---------------------------------------------------------------- apartments (bay 3.4 m) / modern shop
def('APT_A', 3.4, (P) => { // balcony door + window (a 3D balcony sits in front)
  wall(P, '#efebe2'); floorLine(P, '#d9d4c8');
  win(P, 0.1, 0.22, 0.3, 0.74, { mv: 1, curtain: '#e6dcc4', sill: false, frame: '#f8f6f0' });
  win(P, 0.5, 0.22, 0.38, 0.48, { mv: 1, blind: 0.3, frame: '#f8f6f0' });
  P.r(0.06, 0.12, 0.86, 0.05, '#dcd6c9'); P.r(0.06, 0.17, 0.86, 0.012, SHADOW);
});
def('APT_B', 3.4, (P) => {
  wall(P, '#efebe2'); floorLine(P, '#d9d4c8');
  win(P, 0.14, 0.26, 0.27, 0.44, { mv: 1, curtain: '#d8d2c0', frame: '#f8f6f0' });
  win(P, 0.59, 0.26, 0.27, 0.44, { mv: 1, blind: 0.45, frame: '#f8f6f0' });
  P.r(0.44, 0.74, 0.14, 0.1, '#d9dbdc'); P.r(0.455, 0.755, 0.11, 0.07, '#8f9498'); P.r(0.44, 0.84, 0.14, 0.012, SHADOW);
});
def('APT_G', 3.4, (P) => {
  wall(P, '#d9d3c6'); P.r(0, 0, 1, 0.07, '#bfb8a8'); P.r(0, 0.07, 1, 0.012, SHADOW);
  P.r(0.2, 0.16, 0.6, 0.84, '#3b3f44'); P.g(0.23, 0.19, 0.54, 0.81, '#4f6777', '#24323d', 1);
  P.r(0.49, 0.19, 0.02, 0.81, '#3b3f44'); P.r(0.23, 0.36, 0.54, 0.018, '#3b3f44'); P.r(0.45, 0.62, 0.012, 0.1, '#c9cdd0'); P.r(0.54, 0.62, 0.012, 0.1, '#c9cdd0');
  P.r(0.84, 0.4, 0.07, 0.16, '#9a9d9f'); for (let i = 0; i < 4; i++) P.r(0.85, 0.415 + i * 0.035, 0.05, 0.02, '#2a2d32');
  P.r(0, 0.95, 1, 0.05, '#9c9688');
});
def('SHOP_M', 3.4, (P) => { // modern shopfront with a sign fascia
  wall(P, '#d9d3c6'); P.r(0, 0, 1, 0.05, '#bfb8a8');
  P.r(0.03, 0.06, 0.94, 0.19, '#2a2d32'); P.r(0.05, 0.085, 0.9, 0.14, '#f1ede4', 0.5);
  for (let i = 0; i < 3; i++) P.r(0.09 + i * 0.3, 0.12, 0.22, 0.07, ['#c8102e', '#1557b0', '#2f7d32'][i], 0.9);
  P.r(0.03, 0.25, 0.94, 0.75, '#2a2d32'); P.g(0.055, 0.28, 0.55, 0.62, '#5c7686', '#27353f', 1);
  for (let i = 0; i < 4; i++) P.r(0.09 + i * 0.125, 0.62 - (i % 2) * 0.08, 0.08, 0.22 + (i % 2) * 0.08, ['#e9dcc0', '#d9a441', '#9db8c7', '#b8433a'][i], 1);
  P.g(0.64, 0.28, 0.3, 0.72, '#546d7d', '#222f38', 1); P.r(0.785, 0.28, 0.014, 0.72, '#2a2d32'); P.r(0.76, 0.62, 0.012, 0.1, '#c9cdd0');
  P.r(0.055, 0.9, 0.55, 0.1, '#4a4e52');
});

// ---------------------------------------------------------------- hotels (bay 3.6 m)
def('HOTEL', 3.6, (P) => {
  wall(P, '#f1ede6', 0.15, 0.12); P.r(0, 0.955, 1, 0.045, '#dcd7cc'); P.r(0, 0, 1, 0.07, '#e4dfd4'); P.r(0, 0.07, 1, 0.014, SHADOW);
  P.r(0.06, 0.12, 0.88, 0.835, '#f8f6f0'); P.g(0.08, 0.14, 0.84, 0.815, '#4d6a80', '#213140', 1);
  P.r(0.08, 0.14, 0.2, 0.815, '#e9e0c8', 1); P.r(0.36, 0.14, 0.018, 0.815, '#f8f6f0'); P.r(0.64, 0.14, 0.018, 0.815, '#f8f6f0');
  P.r(0.72, 0.14, 0.2, 0.815, '#d6ccb2', 1); P.g(0.08, 0.14, 0.84, 0.06, 'rgba(0,0,0,0.45)', 'rgba(0,0,0,0)');
  P.r(0, 0, 0.03, 1, '#e4dfd4'); P.r(0.03, 0, 0.008, 1, SOFT);
});
def('HOTEL_G', 3.6, (P) => {
  wall(P, '#e6e0d4', 0.15, 0.12); P.r(0, 0, 1, 0.1, '#cfc8b8'); P.r(0, 0.1, 1, 0.016, SHADOW);
  P.g(0.12, 0.14, 0.76, 0.86, '#6a8798', '#2a3b47', 1); P.r(0.49, 0.14, 0.02, 0.86, '#c9b37a'); P.r(0.12, 0.14, 0.76, 0.02, '#c9b37a'); P.r(0.12, 0.42, 0.76, 0.014, '#c9b37a');
  P.g(0.16, 0.5, 0.3, 0.5, 'rgba(255,220,150,0.35)', 'rgba(255,220,150,0.05)');
  P.r(0, 0.12, 0.12, 0.88, '#ded7c8'); P.r(0.88, 0.12, 0.12, 0.88, '#ded7c8'); P.r(0.115, 0.12, 0.008, 0.88, SHADOW);
  P.r(0, 0.95, 1, 0.05, '#a8a294');
});

// ---------------------------------------------------------------- offices (bay 3.6 m)
def('OFF_BAND', 3.6, (P) => {
  wall(P, '#e2dfd8', 0.2, 0.15);
  P.r(0, 0.14, 1, 0.5, '#30353a'); P.g(0, 0.155, 1, 0.47, '#7d99ab', '#405464', 1);
  P.r(0.495, 0.155, 0.014, 0.47, '#30353a'); P.r(0, 0.155, 0.007, 0.47, '#30353a'); P.r(0.993, 0.155, 0.007, 0.47, '#30353a');
  P.g(0.03, 0.155, 0.44, 0.16, '#dfe3e6', '#b9bfc4', 1);
  P.r(0, 0.64, 1, 0.012, SHADOW); P.r(0, 0.985, 1, 0.015, SOFT); P.r(0, 0.125, 1, 0.015, SOFT);
});
def('OFF_GRID', 3.6, (P) => {
  wall(P, '#dedad2', 0.3, 0.25); P.r(0, 0, 0.012, 1, SOFT); P.r(0, 0.985, 1, 0.015, SHADOW);
  P.r(0.1, 0.16, 0.8, 0.62, '#b9b4a8'); P.r(0.1, 0.16, 0.8, 0.02, SHADOW);
  win(P, 0.14, 0.2, 0.33, 0.54, { frame: '#3a3f44', g0: '#6f8a9b', g1: '#33444f', sill: false, blind: 0.25 });
  win(P, 0.53, 0.2, 0.33, 0.54, { frame: '#3a3f44', g0: '#6f8a9b', g1: '#33444f', sill: false });
});
def('OFF_G', 3.6, (P) => {
  wall(P, '#cfcac0', 0.25, 0.2); P.r(0, 0, 1, 0.12, '#8d9296'); P.r(0, 0.12, 1, 0.014, SHADOW);
  P.g(0.1, 0.15, 0.8, 0.85, '#6c8a9c', '#2a3a45', 1); P.r(0.49, 0.15, 0.016, 0.85, '#2f3338'); P.r(0.1, 0.4, 0.8, 0.014, '#2f3338');
  P.r(0, 0.13, 0.1, 0.87, '#b5b0a5'); P.r(0.9, 0.13, 0.1, 0.87, '#b5b0a5'); P.r(0, 0.95, 1, 0.05, '#8c877c');
});

// ---------------------------------------------------------------- tower curtain walls (bay 3 m × 3.7 m)
function curtain(P, k) {
  P.g(0, 0, 1, 1, '#b3bcc4', '#98a2ab', 1);
  if (k === 0) {
    P.r(0, 0.78, 1, 0.22, '#7e8891', 0.25); P.r(0, 0.78, 1, 0.012, '#5c646c'); P.r(0, 0.988, 1, 0.012, '#5c646c');
    P.r(0, 0, 0.014, 1, '#646c74'); P.r(0.5, 0, 0.01, 0.78, '#767e86');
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
def('CW_A', 3, (P) => curtain(P, 0));
def('CW_B', 3, (P) => curtain(P, 1));
def('CW_C', 3, (P) => curtain(P, 2));
def('CW_G', 6, (P) => { // double-height lobby
  P.clear('#3a3e43'); P.r(0, 0, 1, 0.1, '#d9dcde'); P.r(0, 0.1, 1, 0.015, 'rgba(0,0,0,0.4)');
  P.g(0.06, 0.13, 0.88, 0.87, '#8fa9b8', '#33444f', 1);
  for (let i = 1; i < 4; i++) P.r(0.06 + i * 0.22 - 0.006, 0.13, 0.012, 0.87, '#2f3338');
  P.r(0.06, 0.55, 0.88, 0.012, '#2f3338'); P.g(0.1, 0.6, 0.8, 0.4, 'rgba(255,214,150,0.4)', 'rgba(255,214,150,0.08)');
  P.r(0, 0.11, 0.06, 0.89, '#c9cccf'); P.r(0.94, 0.11, 0.06, 0.89, '#c9cccf'); P.r(0, 0.965, 1, 0.035, '#55595e');
});

// ---------------------------------------------------------------- villas (bay 3.6 m)
def('VILLA_W', 3.6, (P) => {
  wall(P, '#f3f0ea', 0.16, 0.14); P.r(0, 0.985, 1, 0.015, SOFT);
  win(P, 0.24, 0.24, 0.52, 0.52, { mv: 2, curtain: '#e9e2d0', frame: '#fbfaf6' });
  shutter(P, 0.1, 0.23, 0.12, 0.54, '#8a6a44', '#62492c'); shutter(P, 0.78, 0.23, 0.12, 0.54, '#8a6a44', '#62492c');
});
def('VILLA_G', 3.6, (P) => {
  wall(P, '#f3f0ea', 0.16, 0.14); P.r(0, 0.9, 1, 0.1, '#c9bfa8'); P.r(0, 0.9, 1, 0.012, SOFT);
  P.r(0.17, 0.17, 0.66, 0.73, '#fbfaf6'); P.g(0.2, 0.2, 0.6, 0.7, '#56707f', '#25343f', 1);
  P.r(0.39, 0.2, 0.02, 0.7, '#fbfaf6'); P.r(0.59, 0.2, 0.02, 0.7, '#fbfaf6'); P.r(0.2, 0.2, 0.18, 0.7, '#e6dfcc', 1);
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
  P.r(0.06, 0.12, 0.88, 0.13, '#4a4f54'); P.g(0.07, 0.13, 0.86, 0.11, '#9fb6c2', '#6f8794', 1);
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
def('WS', 4.5, (P) => { // workshop wall: rendered plinth, steel-framed window
  wall(P, '#e4dfd4', 0.32, 0.3);
  P.r(0.14, 0.2, 0.72, 0.36, '#3c4146'); P.g(0.155, 0.215, 0.69, 0.33, '#7f98a6', '#42545f', 1);
  for (let i = 1; i < 5; i++) P.r(0.155 + (i * 0.69) / 5 - 0.005, 0.215, 0.01, 0.33, '#3c4146');
  P.r(0.155, 0.37, 0.69, 0.01, '#3c4146'); P.r(0.293, 0.215, 0.138, 0.155, '#aebcc4', 1);
  P.r(0.12, 0.565, 0.76, 0.02, '#bdb7aa'); P.r(0.12, 0.585, 0.76, 0.012, SHADOW);
  P.r(0, 0.8, 1, 0.2, '#8f8b82'); P.r(0, 0.8, 1, 0.012, 'rgba(0,0,0,0.3)');
  P.g(0.3, 0.6, 0.05, 0.2, 'rgba(60,50,40,0.3)', 'rgba(60,50,40,0)'); P.r(0, 0, 1, 0.05, '#c9c3b6'); P.r(0, 0.05, 1, 0.012, SHADOW);
});
def('ROLL', 4.5, (P) => { // roll-up door bay
  wall(P, '#e4dfd4', 0.32, 0.3); P.r(0, 0, 1, 0.05, '#c9c3b6');
  P.r(0.08, 0.24, 0.84, 0.76, '#33373c'); P.r(0.1, 0.2, 0.8, 0.07, '#4a4f55');
  P.g(0.11, 0.27, 0.78, 0.73, '#566a78', '#3f505c');
  for (let y = 0.275; y < 0.99; y += 0.033) { P.r(0.11, y, 0.78, 0.007, 'rgba(0,0,0,0.35)'); P.r(0.11, y + 0.007, 0.78, 0.006, 'rgba(255,255,255,0.14)'); }
  for (let i = 0; i < 4; i++) P.r(0.2 + i * 0.17, 0.44, 0.1, 0.06, '#8fa5b0', 1);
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
  P.arch(0.24, 0.16, 0.52, 0.66, '#d9d1bf'); P.arch(0.28, 0.2, 0.44, 0.6, '#31434f', 1);
  P.r(0.49, 0.2, 0.02, 0.6, '#f4f0e6'); P.r(0.28, 0.5, 0.44, 0.016, '#f4f0e6');
  P.r(0, 0.86, 1, 0.14, '#b9b19f'); P.r(0, 0.86, 1, 0.012, SHADOW);
});
def('CIV_D', 4, (P) => {
  TILE_STONE(P); P.r(0, 0, 1, 0.06, '#d6cebc');
  P.r(0.14, 0.1, 0.72, 0.9, '#d9d1bf'); P.g(0.2, 0.16, 0.6, 0.84, '#7e9aaa', '#2c3c47', 1);
  P.r(0.2, 0.36, 0.6, 0.02, '#2f3338'); P.r(0.49, 0.36, 0.02, 0.64, '#2f3338'); P.r(0.34, 0.36, 0.012, 0.64, '#2f3338'); P.r(0.65, 0.36, 0.012, 0.64, '#2f3338');
  P.g(0.22, 0.5, 0.56, 0.5, 'rgba(255,225,170,0.4)', 'rgba(255,225,170,0.1)'); P.r(0, 0.96, 1, 0.04, '#a8a08e');
});
function TILE_STONE(P) { if (P.photo) P.clear('#ebe5d8'); else PAINTERS[TILES.STONE.layer](P); }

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
export const SLOTS = ['plaster', 'plaster_old', 'brick', 'roof_tiles', 'metal_corrugated', 'concrete_wall', 'concrete'];
export const SLOT_SIZE = [3, 4, 1.3, 2.6, 3, 1.8, 4];
/** Linear max-channel level each slot is normalised to, and how much of its own contrast it keeps. */
const SLOT_LEVEL = [1.0, 0.95, 0.4, 0.42, 0.95, 0.95, 0.95];
const SLOT_CONTRAST = [1.8, 0.4, 0.8, 1, 0.9, 0.6, 0.7];
const SLOT_BUMP = [1.4, 0.5, 0.9, 1, 1, 0.8, 0.7];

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
    const gain = SLOT_LEVEL[l] / Math.max(ar, ag, ab, 1e-4), ct = SLOT_CONTRAST[l];
    for (let i = 0; i < px * 4; i += 4) {
      const r = (ar + (toLin[al[i]] - ar) * ct) * gain, g = (ag + (toLin[al[i + 1]] - ag) * ct) * gain, b = (ab + (toLin[al[i + 2]] - ab) * ct) * gain;
      A[base + i] = toS[r <= 0 ? 0 : r >= 1 ? 4096 : (r * 4096) | 0]; A[base + i + 1] = toS[g <= 0 ? 0 : g >= 1 ? 4096 : (g * 4096) | 0]; A[base + i + 2] = toS[b <= 0 ? 0 : b >= 1 ? 4096 : (b * 4096) | 0];
      A[base + i + 3] = 215;
    }
    if (set.arm) { const arm = read(set.arm); for (let i = 0; i < px * 4; i += 4) A[base + i + 3] = arm[i + 1]; }
    if (set.normal) {
      const nm = read(set.normal), bump = SLOT_BUMP[l];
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
