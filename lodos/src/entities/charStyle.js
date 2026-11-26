// Character styling on realistic skins (characterSkins.js): hairstyles, beards / moustaches and tattoos — used by the
// barber / tattoo parlours (gameplay/salon.js) for the player (Deniz). Everything is derived at runtime from the
// avatar's own data, so nothing floats: the scanned head's hair is baked into its texture and its mesh is fixed, so
//   · HEAD PAINT: a copy of the avatar atlas is repainted in the head UV island by a tiny software rasteriser that knows
//     the bind-pose 3D position of every texel: baked hair → scalp skin (kel / any new style), new hair colour under
//     the new style, sides stubble (fade), beard / moustache / stubble paint. (One CanvasTexture per styled head.)
//   · HAIR / BEARD SHELLS: the head's own scalp / jaw triangles (bind pose), subdivided and pushed out radially from the
//     head centre by a style thickness that tapers to ~0 at the hairline → a shell that hugs the scan exactly; plus a
//     hanging curtain (uzun) or a bun (topuz). Rigidly attached to the procedural HEAD bone with the skin's own head
//     bone matrix (X·IBM, or the body-shape one), so it moves exactly like the skinned head. Triplanar strand shader
//     (bind-space position) — no UV seams. ≤ 2 draw calls (hair, beard).
//   · TATTOOS: decal SkinnedMeshes built from the body mesh's own triangles (bind / T pose, planar projection around a
//     joint), sharing the body skeleton (so animation and body shape apply). One merged draw call. The fragment shader
//     samples the body texture under the decal and only inks texels that look like skin → tattoos show on bare arms /
//     neckline (tee, tank top) and vanish under sleeves automatically.
//   Without a skin (pack missing / far LOD) the style is simply not drawn (procedural fallback keeps its own hair).
//
// API
//   HAIR_STYLES, BEARD_STYLES, HAIR_COLORS, TATTOO_DESIGNS, TATTOO_SLOTS        catalogues (Turkish names)
//   DEFAULT_STYLE, normalizeStyle(s) → { hair, beard, color, tattoos: { slot: design } }
//   createStyler(game) → { apply(character, style|null), refresh(character), update(), stats, dispose() }
//     apply() keeps the style on the character (character._style) and rebuilds on the next update() and whenever the
//     character's skin changes (outfit). update() is cheap per frame (reference checks + visibility sync).
import * as THREE from 'three';
import { BONE } from './characterModel.js';

export const HAIR_STYLES = Object.freeze([
  { id: 'dogal', name: 'Doğal', desc: 'Deniz\'in kendi saçı', price: 0 },
  { id: 'kisa', name: 'Kısa kesim', desc: 'Klasik makas, düzgün yan', price: 80 },
  { id: 'fade', name: 'Fade', desc: 'Yanlar sıfır, üstü dolgun', price: 120 },
  { id: 'uzun', name: 'Uzun saç', desc: 'Omuzlara kadar', price: 220 },
  { id: 'kel', name: 'Kel', desc: 'Usturayla sıfır', price: 60 },
  { id: 'topuz', name: 'Topuz', desc: 'Geriye toplanmış, yanlar kısa', price: 160 },
  { id: 'kivircik', name: 'Kıvırcık', desc: 'Hacimli bukleler', price: 180 },
]);
export const BEARD_STYLES = Object.freeze([
  { id: 'yok', name: 'Sinek kaydı', desc: 'Tertemiz tıraş', price: 40 },
  { id: 'kirli', name: 'Kirli sakal', desc: 'Üç günlük', price: 50 },
  { id: 'sakal', name: 'Gür sakal', desc: 'Dolgun, düzgün hatlı', price: 140 },
  { id: 'keci', name: 'Keçi sakalı', desc: 'Çene ve bıyık', price: 100 },
  { id: 'biyik', name: 'Pala bıyık', desc: 'Klasik Türk bıyığı', price: 90 },
]);
export const HAIR_COLORS = Object.freeze([
  { id: 'dogal', name: 'Doğal renk', hex: null, price: 0 },
  { id: 'siyah', name: 'Kuzguni siyah', hex: 0x17120f, price: 120 },
  { id: 'kahve', name: 'Koyu kahve', hex: 0x3b2618, price: 120 },
  { id: 'kumral', name: 'Kumral', hex: 0x6e4b2c, price: 120 },
  { id: 'sari', name: 'Sarı', hex: 0xc9a45f, price: 160 },
  { id: 'kizil', name: 'Kızıl', hex: 0x8e3b1c, price: 160 },
  { id: 'kir', name: 'Kır', hex: 0xa7a39c, price: 140 },
]);
// atlas 1024×512: cells of 256 (bogaz spans two)
export const TATTOO_DESIGNS = Object.freeze([
  { id: 'lale', name: 'Lale', cell: [0, 0, 1, 1] },
  { id: 'nazar', name: 'Nazar boncuğu', cell: [1, 0, 1, 1] },
  { id: 'marti', name: 'Martı', cell: [2, 0, 1, 1] },
  { id: 'kurt', name: 'Kurt', cell: [3, 0, 1, 1] },
  { id: 'anne', name: '"Anne"', cell: [0, 1, 1, 1] },
  { id: 'capa', name: 'Çapa', cell: [1, 1, 1, 1] },
  { id: 'bogaz', name: 'Boğaz silüeti', cell: [2, 1, 2, 1] },
]);
// bind (T) pose, avatar space: +Z forward, +X the character's left. bone a → b along the limb; dir = projector side.
export const TATTOO_SLOTS = Object.freeze([
  { id: 'onkol_sol', name: 'Sol önkol', a: BONE.LAL, b: BONE.HAL, t: 0.5, dir: [0, 0.72, 0.7], size: 0.12 },
  { id: 'onkol_sag', name: 'Sağ önkol', a: BONE.LAR, b: BONE.HAR, t: 0.5, dir: [0, 0.72, 0.7], size: 0.12 },
  { id: 'kol_sol', name: 'Sol pazı', a: BONE.UAL, b: BONE.LAL, t: 0.55, dir: [0, 0.55, 0.84], size: 0.11 },
  { id: 'kol_sag', name: 'Sağ pazı', a: BONE.UAR, b: BONE.LAR, t: 0.55, dir: [0, 0.55, 0.84], size: 0.11 },
  { id: 'gogus', name: 'Göğüs', a: BONE.CHEST, b: BONE.NECK, t: 0.7, off: [0.075, 0, 0], dir: [0, 0, 1], size: 0.1, up: true },
  { id: 'sirt', name: 'Sırt', a: BONE.CHEST, b: BONE.NECK, t: 0.5, off: [0, 0, 0], dir: [0, 0, -1], size: 0.13, up: true },
]);
export const DEFAULT_STYLE = Object.freeze({ hair: 'dogal', beard: 'yok', color: 'dogal', tattoos: Object.freeze({}) });

export function normalizeStyle(s) {
  const o = s && typeof s === 'object' ? s : {};
  const has = (list, id) => list.some((x) => x.id === id);
  const tattoos = {};
  if (o.tattoos && typeof o.tattoos === 'object') for (const sl of TATTOO_SLOTS) if (has(TATTOO_DESIGNS, o.tattoos[sl.id])) tattoos[sl.id] = o.tattoos[sl.id];
  return { hair: has(HAIR_STYLES, o.hair) ? o.hair : 'dogal', beard: has(BEARD_STYLES, o.beard) ? o.beard : 'yok', color: has(HAIR_COLORS, o.color) ? o.color : 'dogal', tattoos };
}
const styleKey = (s) => `${s.hair}|${s.beard}|${s.color}|${TATTOO_SLOTS.map((t) => s.tattoos[t.id] || '').join(',')}`;
const headKey = (s) => `${s.hair}|${s.beard}|${s.color}`;
const hairStyleKeeps = (h) => h === 'kisa' || h === 'uzun' || h === 'kivircik';
const isPlain = (s) => s.hair === 'dogal' && s.beard === 'yok' && s.color === 'dogal';

// ------------------------------------------------------------------------------------------------ math helpers
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const ss = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const lerpTable = (tab, x) => {
  if (x <= tab[0][0]) return tab[0][1];
  for (let i = 1; i < tab.length; i++) if (x <= tab[i][0]) { const [x0, y0] = tab[i - 1], [x1, y1] = tab[i]; return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0); }
  return tab[tab.length - 1][1];
};
function hash3(x, y, z) { let h = (x * 374761393 + y * 668265263 + z * 2147483647) | 0; h = (h ^ (h >>> 13)) * 1274126177; h ^= h >>> 16; return (h & 0xffff) / 65535; }
function vnoise(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  const l = (a, b, t) => a + (b - a) * t;
  return l(l(l(hash3(xi, yi, zi), hash3(xi + 1, yi, zi), u), l(hash3(xi, yi + 1, zi), hash3(xi + 1, yi + 1, zi), u), v),
    l(l(hash3(xi, yi, zi + 1), hash3(xi + 1, yi, zi + 1), u), l(hash3(xi, yi + 1, zi + 1), hash3(xi + 1, yi + 1, zi + 1), u), v), w);
}

// ------------------------------------------------------------------------------------------------ head analysis
const analysisCache = new WeakMap();      // avatar → analysis
function analyzeHead(av) {
  let A = analysisCache.get(av);
  if (A) return A;
  const g = av.geometry, P = g.attributes.position.array, UVa = g.attributes.uv, I = g.index.array, d = av.data;
  const uvArr = UVa.array, uvn = UVa.normalized ? 1 / 65535 : 1;
  const hs = d.headStart, he = d.headStart + d.headCount;
  let vmin = 1, vmax = 0;
  for (let i = hs; i < he; i++) { const v = uvArr[I[i] * 2 + 1] * uvn; vmin = Math.min(vmin, v); vmax = Math.max(vmax, v); }
  const vcut = vmin + 0.32 * (vmax - vmin);      // the big skin island (face + scalp) sits above the eyes / teeth islands
  const tris = [];
  for (let i = hs; i < he; i += 3) {
    const a = I[i], b = I[i + 1], c = I[i + 2];
    const vc = (uvArr[a * 2 + 1] + uvArr[b * 2 + 1] + uvArr[c * 2 + 1]) * uvn / 3;
    if (vc > vcut) tris.push(a, b, c);
  }
  let top = -1e9, backZ = 1e9, noseZ = -1e9, noseY = 0, minY = 1e9;
  const seen = new Set(tris);
  for (const v of seen) {
    const x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2];
    if (y > top) top = y;
    if (z < backZ) backZ = z;
    if (y < minY) minY = y;
    if (Math.abs(x) < 0.012 && z > noseZ && y > minY + 0.03) { noseZ = z; noseY = y; }
  }
  // nose search again now that minY is final (the first pass could pick a chin vertex early)
  noseZ = -1e9;
  for (const v of seen) { const x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2]; if (Math.abs(x) < 0.012 && y > minY + 0.06 && z > noseZ) { noseZ = z; noseY = y; } }
  let halfW = 0.05;
  for (const v of seen) { const y = P[v * 3 + 1]; if (y > noseY && y < noseY + 0.06) halfW = Math.max(halfW, Math.abs(P[v * 3])); }
  const span = Math.max(0.08, top - noseY), depth = Math.max(0.1, noseZ - backZ);
  const C = new THREE.Vector3(0, noseY + 0.42 * span, backZ + 0.47 * depth);
  const Cb = new THREE.Vector3(0, noseY - 0.1 * span, backZ + 0.42 * depth);
  A = { av, P, uv: uvArr, uvn, tris, top, noseY, noseZ, backZ, halfW, span, depth, C, Cb, ref: null };
  analysisCache.set(av, A);
  return A;
}
// normalised head coordinates of a bind-space point: X (±1 = ear width), Y (0 nose tip … 1 crown), Z (0 back … 1 nose)
function nrm(A, x, y, z, out) { out.X = x / A.halfW; out.Y = (y - A.noseY) / A.span; out.Z = (z - A.backZ) / A.depth; return out; }

// ------------------------------------------------------------------------------------------------ style masks
// hairline height (Y) as a function of depth Z: high on the forehead, above the ears on the sides, low at the nape
const HAIRLINE = [[0, -0.42], [0.22, -0.38], [0.36, 0.2], [0.5, 0.32], [0.6, 0.42], [0.7, 0.6], [0.8, 0.76], [1, 0.84]];
const HAIRLINE_LONG = [[0, -0.6], [0.3, -0.5], [0.45, -0.1], [0.58, 0.18], [0.7, 0.55], [0.8, 0.74], [1, 0.82]];
function natural(n, drop = 0) { const hl = lerpTable(HAIRLINE, n.Z) - drop; return ss(hl - 0.03, hl + 0.06, n.Y); }
function ears(n) { return Math.abs(n.X) > 0.8 && n.Y > -0.35 && n.Y < 0.3 && n.Z > 0.32 && n.Z < 0.66 ? 1 : 0; }
/** coverage 0..1 and thickness (m) of a hairstyle at a point */
function hairAt(style, n, x, y, z, out) {
  let m = 0, t = 0;
  switch (style) {
    case 'kisa': m = natural(n, 0.02); t = 0.004 + 0.004 * ss(0.35, 0.95, n.Y); break;
    case 'fade': m = natural(n, 0.02) * ss(0.48, 0.66, n.Y); t = 0.004 + 0.016 * ss(0.55, 1.0, n.Y) * ss(0.25, 0.9, n.Z); break;
    case 'uzun': { const hl = lerpTable(HAIRLINE_LONG, n.Z); m = ss(hl - 0.03, hl + 0.06, n.Y); t = 0.007 + 0.006 * ss(0.3, 0.95, n.Y); break; }
    case 'topuz': m = natural(n, 0.0); t = 0.003 + 0.003 * ss(0.5, 1, n.Y); break;
    case 'kivircik': {
      m = natural(n, 0.04);
      const b = vnoise(x * 75, y * 75, z * 75);
      t = (0.014 + 0.016 * ss(0.3, 0.95, n.Y)) * (0.7 + 0.6 * b);
      break;
    }
    default: m = 0;
  }
  out.m = m * (1 - ears(n) * (style === 'uzun' ? 0 : 1)); out.t = t;
  return out;
}
function lipsHole(n) {
  // mouth opening / lips (front, around the mouth line)
  const dy = (n.Y + 0.34) / 0.12, dx = n.X / 0.5;
  return n.Z > 0.78 ? 1 - ss(0.75, 1.05, dx * dx + dy * dy) : 0;
}
function moustache(n) {
  // trimmed moustache over the upper lip (beards / goatee)
  const ax = Math.abs(n.X), front = ss(0.72, 0.82, n.Z);
  const yc = -0.165 - 0.07 * ss(0.2, 0.46, ax), hw = 0.055 - 0.015 * ss(0.25, 0.5, ax);
  return front * (1 - ss(hw * 0.6, hw, Math.abs(n.Y - yc))) * (1 - ss(0.46, 0.54, ax)) * (1 - ss(-0.1, -0.075, n.Y));
}
function biyik(n) {
  // classic Turkish moustache (pala bıyık): full over the upper lip, the ends curving down past the mouth corners
  const ax = Math.abs(n.X), front = ss(0.68, 0.8, n.Z);
  const yc = -0.165 - 0.2 * ss(0.22, 0.58, ax), hw = 0.07 - 0.03 * ss(0.3, 0.62, ax);
  const band = 1 - ss(hw * 0.65, hw, Math.abs(n.Y - yc));
  return front * band * (1 - ss(0.56, 0.66, ax)) * (1 - ss(-0.1, -0.075, n.Y));
}
function chinZone(n) {
  const front = ss(0.6, 0.75, n.Z), w = 1 - ss(0.3, 0.4, Math.abs(n.X));
  return front * w * (1 - ss(-0.48, -0.43, n.Y)) * ss(-0.82, -0.72, n.Y);
}
function fullBeard(n) {
  const ax = Math.abs(n.X);
  const cheekTop = lerpTable([[0, -0.1], [0.45, -0.22], [0.62, -0.1], [0.8, 0.06], [0.95, 0.18], [1.1, 0.28]], ax);   // sloping cheek line: mouth corner → sideburn
  const upper = 1 - ss(cheekTop - 0.04, cheekTop + 0.03, n.Y);
  const back = ss(0.4, 0.5, n.Z), neck = ss(-0.95, -0.82, n.Y + (1 - n.Z) * 0.2);
  return Math.max(moustache(n), upper * back * neck * (1 - lipsHole(n)));
}
function beardAt(style, n) {
  switch (style) {
    case 'sakal': return fullBeard(n);
    case 'kirli': return fullBeard(n);
    case 'keci': return Math.max(moustache(n) * 0.95, chinZone(n)) * (1 - lipsHole(n) * 0.9);
    case 'biyik': return biyik(n);
    default: return 0;
  }
}
const BEARD_THICK = { sakal: 0.005, keci: 0.0045, biyik: 0.004 };

// ------------------------------------------------------------------------------------------------ shells
const _n = { X: 0, Y: 0, Z: 0 }, _h = { m: 0, t: 0 }, _v = new THREE.Vector3();
/** Head skin triangles where maskFn > 0, deduplicated, subdivided (radial midpoints), pushed out from `centre`. */
function buildShell(A, maskFn, centre, levels) {
  const P = A.P, tris = A.tris;
  const keyOf = (x, y, z) => `${Math.round(x * 5000)},${Math.round(y * 5000)},${Math.round(z * 5000)}`;
  const vmap = new Map(), pos = [], idx = [];
  const vert = (x, y, z) => { const k = keyOf(x, y, z); let i = vmap.get(k); if (i === undefined) { i = pos.length / 3; pos.push(x, y, z); vmap.set(k, i); } return i; };
  const mAt = (i) => maskFn(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]).m;
  for (let k = 0; k < tris.length; k += 3) {
    const a = tris[k], b = tris[k + 1], c = tris[k + 2];
    const ia = vert(P[a * 3], P[a * 3 + 1], P[a * 3 + 2]), ib = vert(P[b * 3], P[b * 3 + 1], P[b * 3 + 2]), ic = vert(P[c * 3], P[c * 3 + 1], P[c * 3 + 2]);
    if (Math.max(mAt(ia), mAt(ib), mAt(ic)) > 0.02) idx.push(ia, ib, ic);
  }
  // radial midpoint subdivision (smooths the faceted scan and gives curls / strands room)
  let cur = idx;
  for (let l = 0; l < levels; l++) {
    const emap = new Map(), next = [];
    const mid = (i, j) => {
      const k = i < j ? i * 100000 + j : j * 100000 + i;
      let m = emap.get(k);
      if (m !== undefined) return m;
      const ax = pos[i * 3] - centre.x, ay = pos[i * 3 + 1] - centre.y, az = pos[i * 3 + 2] - centre.z;
      const bx = pos[j * 3] - centre.x, by = pos[j * 3 + 1] - centre.y, bz = pos[j * 3 + 2] - centre.z;
      const ra = Math.hypot(ax, ay, az), rb = Math.hypot(bx, by, bz);
      _v.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2);
      const r = (ra + rb) / 2, l0 = _v.length() || 1;
      _v.multiplyScalar(r / l0);
      m = pos.length / 3; pos.push(centre.x + _v.x, centre.y + _v.y, centre.z + _v.z);
      emap.set(k, m);
      return m;
    };
    for (let k = 0; k < cur.length; k += 3) {
      const a = cur[k], b = cur[k + 1], c = cur[k + 2], ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
      next.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
    }
    cur = next;
  }
  // displace
  const out = new Float32Array(pos.length);
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2];
    const h = maskFn(x, y, z);
    _v.set(x - centre.x, y - centre.y, z - centre.z).normalize();
    const m = clamp(h.m, 0, 1), r = ss(0.04, 0.55, m);
    const d = -0.0035 * (1 - r) + (0.0012 + h.t * Math.pow(m, 1.1)) * r;     // uncovered vertices sink under the skin
    out[i] = x + _v.x * d; out[i + 1] = y + _v.y * d; out[i + 2] = z + _v.z * d;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(out, 3));
  g.setIndex(cur);
  g.computeVertexNormals();
  return g;
}
function mergeGeos(list) {
  const geos = list.filter(Boolean);
  if (!geos.length) return null;
  let nv = 0, ni = 0;
  for (const g of geos) { nv += g.attributes.position.count; ni += g.index ? g.index.count : g.attributes.position.count; }
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), idx = new Uint32Array(ni);
  let ov = 0, oi = 0;
  for (const g of geos) {
    const n = g.attributes.position.count;
    pos.set(g.attributes.position.array, ov * 3); nor.set(g.attributes.normal.array, ov * 3);
    if (g.index) for (let i = 0; i < g.index.count; i++) idx[oi++] = g.index.array[i] + ov;
    else for (let i = 0; i < n; i++) idx[oi++] = ov + i;
    ov += n;
    g.dispose();
  }
  const m = new THREE.BufferGeometry();
  m.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  m.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  m.setIndex(new THREE.BufferAttribute(idx, 1));
  return m;
}
/** Long hair: a curved curtain from above the ears down to the shoulders, round the back of the head. */
function curtain(A) {
  // the widest horizontal section of the skull (above the ears) → hair hangs straight down from it, flaring a little
  const C = A.C, cols = 22, rows = 9, th = 1.72;
  let ax = A.halfW, azb = C.z - A.backZ;
  for (let k = 0; k < A.tris.length; k++) {
    const v = A.tris[k], y = A.P[v * 3 + 1];
    if (y < A.noseY + 0.05 * A.span || y > A.noseY + 0.6 * A.span) continue;
    ax = Math.max(ax, Math.abs(A.P[v * 3])); azb = Math.max(azb, C.z - A.P[v * 3 + 2]);
  }
  ax += 0.011; azb += 0.011;
  const azf = (A.noseZ - C.z) * 0.5;
  const y0 = A.noseY + 0.5 * A.span, y1 = A.noseY - 0.92 * A.span;
  const pos = [], idx = [];
  for (let r = 0; r <= rows; r++) {
    const s = r / rows;
    for (let c = 0; c <= cols; c++) {
      const a = -th + (2 * th * c) / cols, sx = Math.sin(a), cz = -Math.cos(a);
      const az = cz < 0 ? azb : azf;
      const rad = 1 / Math.sqrt((sx / ax) ** 2 + (cz / az) ** 2);
      const side = ss(1.1, th, Math.abs(a));
      const len = 1 - 0.22 * side + 0.05 * (hash3(c, 7, 3) - 0.5) * (r === rows ? 1 : 0);
      const y = y0 + (y1 - y0) * s * len;
      const top = 1 - ss(0, 0.25, s);                     // the top row tucks under the scalp shell
      const wave = 1 + 0.035 * Math.sin(c * 1.9 + r * 0.6) * ss(0.1, 0.5, s);
      const nape = cz < 0 ? 1 - 0.08 * ss(0.35, 0.6, s) * (1 - ss(0.55, 1, s)) * (-cz) : 1;      // drapes in under the occiput
      const flare = (1 + 0.04 * s + 0.06 * s * s - 0.05 * top) * wave;
      pos.push(sx * rad * flare * (1 - 0.06 * ss(0.15, 0.6, s)), y, C.z + cz * rad * flare * nape);
    }
  }
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const a = r * (cols + 1) + c, b = a + 1, d = a + cols + 1, e = d + 1;
    idx.push(a, d, b, b, d, e);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  // normals point outward (away from the head axis)
  const n = g.attributes.normal, p = g.attributes.position;
  for (let i = 0; i < n.count; i++) { const ox = p.getX(i), oz = p.getZ(i) - C.z; if (n.getX(i) * ox + n.getZ(i) * oz < 0) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i)); }
  return g;
}
function bun(A) {
  const C = A.C, dir = new THREE.Vector3(0, 0.62, -0.78).normalize();
  let r = 0;
  for (let k = 0; k < A.tris.length; k++) { const v = A.tris[k]; _v.set(A.P[v * 3] - C.x, A.P[v * 3 + 1] - C.y, A.P[v * 3 + 2] - C.z); r = Math.max(r, _v.dot(dir)); }
  const g = new THREE.SphereGeometry(0.036, 12, 9);
  g.scale(1, 0.88, 0.95);
  g.translate(C.x + dir.x * (r + 0.026), C.y + dir.y * (r + 0.026), C.z + dir.z * (r + 0.026));
  const band = new THREE.TorusGeometry(0.03, 0.006, 6, 14);
  band.lookAt(dir); band.translate(C.x + dir.x * (r + 0.006), C.y + dir.y * (r + 0.006), C.z + dir.z * (r + 0.006));
  g.deleteAttribute('uv'); band.deleteAttribute('uv');
  return [g, band];
}
const shellCache = new WeakMap();    // avatar → Map(key → geometry)
function shellGeo(A, kind, style) {
  let m = shellCache.get(A.av);
  if (!m) { m = new Map(); shellCache.set(A.av, m); }
  const key = kind + ':' + style;
  if (m.has(key)) return m.get(key);
  let g = null;
  if (kind === 'hair' && style !== 'dogal' && style !== 'kel') {
    const fn = (x, y, z) => hairAt(style, nrm(A, x, y, z, _n), x, y, z, _h);
    const parts = [buildShell(A, fn, A.C, 2)];
    if (style === 'uzun') parts.push(curtain(A));
    if (style === 'topuz') parts.push(...bun(A));
    g = mergeGeos(parts);
  } else if (kind === 'beard' && BEARD_THICK[style]) {
    const t = BEARD_THICK[style];
    const fn = (x, y, z) => { _h.m = beardAt(style, nrm(A, x, y, z, _n)); _h.t = t * (0.8 + 0.4 * vnoise(x * 160, y * 160, z * 160)); return _h; };
    g = buildShell(A, fn, A.Cb, 2);
  }
  if (g) { g.computeBoundingSphere(); }
  m.set(key, g);
  return g;
}

// ------------------------------------------------------------------------------------------------ hair material
let strandTex = null;
function strandTexture() {
  if (strandTex) return strandTex;
  const S = 128, cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const c = cv.getContext('2d');
  c.fillStyle = '#7a7a7a'; c.fillRect(0, 0, S, S);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 2600; i++) {
    const x = rnd() * S, y = rnd() * S, len = 16 + rnd() * 60, lite = rnd() > 0.55;
    c.strokeStyle = lite ? `rgba(255,255,255,${0.18 + rnd() * 0.3})` : `rgba(0,0,0,${0.2 + rnd() * 0.35})`;
    c.lineWidth = 0.7 + rnd() * 1.1;
    const dx = (rnd() - 0.5) * 5;
    for (const oy of [0, -S]) { c.beginPath(); c.moveTo(x, y + oy); c.quadraticCurveTo(x + dx, y + oy + len * 0.5, x + dx * 0.4, y + oy + len); c.stroke(); }
  }
  strandTex = new THREE.CanvasTexture(cv);
  strandTex.wrapS = strandTex.wrapT = THREE.RepeatWrapping;
  strandTex.colorSpace = THREE.NoColorSpace;
  return strandTex;
}
function makeHairMaterial(lambert, color, curly) {
  const m = lambert ? new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide }) : new THREE.MeshStandardMaterial({ color, roughness: 0.78, metalness: 0, side: THREE.DoubleSide });
  m.name = 'hair';
  const tex = strandTexture();
  m.userData.uStrand = { value: tex };
  m.userData.uCurly = { value: curly ? 1 : 0 };
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uStrand = m.userData.uStrand; sh.uniforms.uCurly = m.userData.uCurly;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vHp; varying vec3 vHn;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHp = position; vHn = normal;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vHp; varying vec3 vHn; uniform sampler2D uStrand; uniform float uCurly;')
      .replace('#include <color_fragment>', `#include <color_fragment>
      {
        vec3 w = pow(abs(normalize(vHn)), vec3(4.0)); w /= (w.x + w.y + w.z + 1e-4);
        float sc = mix(7.0, 16.0, uCurly);
        vec3 q = vHp * sc;
        float sx = texture2D(uStrand, vec2(q.z * 1.0 + q.y * 0.35, q.y * 0.35 - q.z * 0.2)).r;
        float sy = texture2D(uStrand, vec2(q.x, q.z * 0.6)).r;
        float sz = texture2D(uStrand, vec2(q.x, q.y * 0.5)).r;
        float s = sx * w.x + sy * w.y + sz * w.z;
        float curl = uCurly * (0.5 + 0.5 * sin(vHp.x * 260.0 + sin(vHp.y * 210.0) * 2.0) * sin(vHp.z * 250.0 + vHp.y * 90.0));
        float lum = dot(diffuseColor.rgb, vec3(0.333));
        float k = mix(1.0, 0.55, smoothstep(0.02, 0.25, lum));      // dark hair needs more strand contrast to read
        diffuseColor.rgb *= mix(1.0 - 0.6 * k, 1.0 + 1.1 * k, s) * (1.0 - 0.4 * curl);
      }`);
  };
  m.customProgramCacheKey = () => 'lodos-hair';
  return m;
}

// ------------------------------------------------------------------------------------------------ head paint
const hexRGB = (h) => [(h >> 16) & 255, (h >> 8) & 255, h & 255];
function sampleRefs(A, src, W, H) {
  // average skin (forehead / cheeks) and baked hair (crown) colours of this head texture
  if (A.ref) return A.ref;
  const sk = [0, 0, 0, 0], hr = [0, 0, 0, 0];
  const P = A.P, uv = A.uv, s = A.uvn;
  for (let k = 0; k < A.tris.length; k++) {
    const v = A.tris[k];
    nrm(A, P[v * 3], P[v * 3 + 1], P[v * 3 + 2], _n);
    const px = Math.min(W - 1, Math.max(0, Math.round(uv[v * 2] * s * W))), py = Math.min(H - 1, Math.max(0, Math.round((1 - uv[v * 2 + 1] * s) * H)));
    const o = (py * W + px) * 4;
    if (_n.Z > 0.78 && _n.Y > 0.3 && _n.Y < 0.6 && Math.abs(_n.X) < 0.55) { sk[0] += src[o]; sk[1] += src[o + 1]; sk[2] += src[o + 2]; sk[3]++; }
    if (_n.Y > 0.9) { hr[0] += src[o]; hr[1] += src[o + 1]; hr[2] += src[o + 2]; hr[3]++; }
  }
  const avg = (a, d) => (a[3] ? [a[0] / a[3], a[1] / a[3], a[2] / a[3]] : d);
  const hair = avg(hr, [60, 40, 28]);
  const l = (hair[0] + hair[1] + hair[2]) / 3, lift = l < 52 ? 52 / Math.max(8, l) : 1;     // very dark samples read as black
  A.ref = { skin: avg(sk, [196, 150, 120]), hair: [hair[0] * lift, hair[1] * lift, hair[2] * lift] };
  return A.ref;
}
const paintCache = new Map();          // avatar key + head style key → { canvas texture, refs }
function paintHead(A, map, style, colorHex) {
  const img = map && map.image;
  if (!img || !(img.width > 0)) return null;
  const key = (A.av.key || A.av.id) + '|' + headKey(style) + '|' + img.width;
  const hit = paintCache.get(key);
  if (hit) { hit.refs++; return hit; }
  const W = img.width, H = img.height;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);
  // head region (uv bbox of the skin island)
  let u0 = 1, u1 = 0, v0 = 1, v1 = 0;
  for (let k = 0; k < A.tris.length; k++) { const v = A.tris[k]; const u = A.uv[v * 2] * A.uvn, w = A.uv[v * 2 + 1] * A.uvn; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, w); v1 = Math.max(v1, w); }
  const rx = Math.max(0, Math.floor(u0 * W) - 2), ry = Math.max(0, Math.floor((1 - v1) * H) - 2);
  const rw = Math.min(W, Math.ceil(u1 * W) + 2) - rx, rh = Math.min(H, Math.ceil((1 - v0) * H) + 2) - ry;
  const data = ctx.getImageData(rx, ry, rw, rh), src = new Uint8ClampedArray(data.data), dst = data.data;
  // refs from the full image coordinates
  const full = { get: (o) => src[o] };
  void full;
  const ref = (() => {
    const tmp = new Uint8ClampedArray(W * H * 4);
    // only the region is needed: map region pixels into the sampler
    for (let y = 0; y < rh; y++) tmp.set(src.subarray(y * rw * 4, (y + 1) * rw * 4), ((y + ry) * W + rx) * 4);
    return sampleRefs(A, tmp, W, H);
  })();
  const skin = ref.skin, hairRef = ref.hair;
  const scalp = [Math.min(255, skin[0] * 1.02 + 2), Math.min(255, skin[1] * 1.01 + 2), Math.min(255, skin[2] * 1.01 + 2)];
  const hc = colorHex == null ? hairRef : hexRGB(colorHex);
  const keepLine = hairStyleKeeps(style.hair);
  const dHS = [hairRef[0] - skin[0], hairRef[1] - skin[1], hairRef[2] - skin[2]], dd = dHS[0] * dHS[0] + dHS[1] * dHS[1] + dHS[2] * dHS[2] || 1;
  const hairStyle = style.hair, beard = style.beard, recolor = style.color !== 'dogal';
  const P = A.P, uv = A.uv, s = A.uvn, tris = A.tris;
  const changeScalp = hairStyle !== 'dogal';
  for (let k = 0; k < tris.length; k += 3) {
    const a = tris[k], b = tris[k + 1], c = tris[k + 2];
    const ax = uv[a * 2] * s * W - rx, ay = (1 - uv[a * 2 + 1] * s) * H - ry;
    const bx = uv[b * 2] * s * W - rx, by = (1 - uv[b * 2 + 1] * s) * H - ry;
    const cx = uv[c * 2] * s * W - rx, cy = (1 - uv[c * 2 + 1] * s) * H - ry;
    const den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(den) < 1e-6) continue;
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx)) - 1), x1 = Math.min(rw - 1, Math.ceil(Math.max(ax, bx, cx)) + 1);
    const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy)) - 1), y1 = Math.min(rh - 1, Math.ceil(Math.max(ay, by, cy)) + 1);
    for (let py = y0; py <= y1; py++) for (let px = x0; px <= x1; px++) {
      const qx = px + 0.5, qy = py + 0.5;
      let w0 = ((by - cy) * (qx - cx) + (cx - bx) * (qy - cy)) / den, w1 = ((cy - ay) * (qx - cx) + (ax - cx) * (qy - cy)) / den, w2 = 1 - w0 - w1;
      const tol = -1.2 / Math.max(4, Math.sqrt(Math.abs(den)));
      if (w0 < tol || w1 < tol || w2 < tol) continue;
      w0 = Math.max(0, w0); w1 = Math.max(0, w1); w2 = Math.max(0, w2);
      const sw = w0 + w1 + w2; w0 /= sw; w1 /= sw; w2 /= sw;
      const x = P[a * 3] * w0 + P[b * 3] * w1 + P[c * 3] * w2, y = P[a * 3 + 1] * w0 + P[b * 3 + 1] * w1 + P[c * 3 + 1] * w2, z = P[a * 3 + 2] * w0 + P[b * 3 + 2] * w1 + P[c * 3 + 2] * w2;
      nrm(A, x, y, z, _n);
      const o = (py * rw + px) * 4;
      let r = src[o], g = src[o + 1], bl = src[o + 2];
      const zone = natural(_n, 0.1) * (1 - ears(_n) * 0.6);
      if (zone > 0 && (changeScalp || recolor)) {
        const hn = clamp(((r - skin[0]) * dHS[0] + (g - skin[1]) * dHS[1] + (bl - skin[2]) * dHS[2]) / dd, 0, 1);
        const was = ss(0.12, 0.5, hn) * zone;
        if (changeScalp && was > 0 && keepLine) {
          // full styles keep the natural hairline / sideburns: the baked hair takes the new colour (its own shading kept)
          const l = clamp((r + g + bl) / (3 * Math.max(20, (hairRef[0] + hairRef[1] + hairRef[2]) / 3)), 0.6, 1.4);
          r += (hc[0] * l - r) * was; g += (hc[1] * l - g) * was; bl += (hc[2] * l - bl) * was;
        } else if (changeScalp && was > 0) {
          const nz = 0.94 + 0.08 * vnoise(x * 90, y * 90, z * 90);
          r += (scalp[0] * nz - r) * was; g += (scalp[1] * nz - g) * was; bl += (scalp[2] * nz - bl) * was;
        } else if (recolor && was > 0) {
          // natural style, new colour: tint the baked hair keeping its strand shading
          const l = clamp((r + g + bl) / (3 * Math.max(20, (hairRef[0] + hairRef[1] + hairRef[2]) / 3)), 0.55, 1.15);
          r += (hc[0] * l - r) * was; g += (hc[1] * l - g) * was; bl += (hc[2] * l - bl) * was;
        }
      }
      if (changeScalp && hairStyle !== 'kel') {
        hairAt(hairStyle, _n, x, y, z, _h);
        let m = _h.m;
        if (hairStyle === 'fade' || hairStyle === 'topuz') {
          // stubble on the clipped sides (fade gradient from the ear up)
          const side = natural(_n, 0.02) * (1 - m);
          const dots = vnoise(x * 900, y * 900, z * 900) > 0.45 ? 1 : 0.35;
          const k2 = side * (hairStyle === 'fade' ? 0.25 + 0.45 * ss(0.0, 0.5, _n.Y) : 0.5) * dots;
          r += (hc[0] - r) * k2; g += (hc[1] - g) * k2; bl += (hc[2] - bl) * k2;
        }
        if (m > 0) {
          const st = 0.72 + 0.4 * vnoise(x * 420, y * 70, z * 420);
          m = Math.min(1, m * 1.1);
          r += (hc[0] * st - r) * m; g += (hc[1] * st - g) * m; bl += (hc[2] * st - bl) * m;
        }
      }
      if (beard !== 'yok') {
        const bm = beardAt(beard, _n);
        if (bm > 0) {
          const dense = beard === 'kirli' ? 0.26 : 0.88;
          const speck = beard === 'kirli' ? (vnoise(x * 1100, y * 1100, z * 1100) > 0.42 ? 1 : 0.3) : 0.75 + 0.35 * vnoise(x * 500, y * 140, z * 500);
          const k2 = bm * dense;
          const bc = beard === 'kirli' ? [hc[0] * 0.75 + 12, hc[1] * 0.75 + 12, hc[2] * 0.75 + 16] : hc;
          r += (bc[0] * speck - r) * k2; g += (bc[1] * speck - g) * k2; bl += (bc[2] * speck - bl) * k2;
        }
      }
      dst[o] = r; dst[o + 1] = g; dst[o + 2] = bl;
    }
  }
  ctx.putImageData(data, rx, ry);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = map.flipY;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = map.anisotropy || 1;
  const entry = { key, tex, refs: 1, hairRef, skin };
  paintCache.set(key, entry);
  return entry;
}
function releasePaint(entry) {
  if (!entry || --entry.refs > 0) return;
  // keep the latest few (style previews flip back and forth)
  if (paintCache.size > 3) {
    for (const [k, e] of paintCache) { if (e.refs <= 0 && paintCache.size > 3) { e.tex.dispose(); paintCache.delete(k); } }
  }
}

// ------------------------------------------------------------------------------------------------ tattoos
let inkAtlas = null;
function drawDesigns(c) {
  const ink = '#1b2130', red = '#b3262e', blue = '#1f5fb8', light = '#7fc4f0';
  const cell = (cx, cy, fn, w = 1) => { c.save(); c.translate(cx * 256, cy * 256); c.beginPath(); c.rect(4, 4, 256 * w - 8, 248); c.clip(); fn(); c.restore(); };
  c.lineCap = 'round'; c.lineJoin = 'round';
  // lale (tulip)
  cell(0, 0, () => {
    c.strokeStyle = ink; c.lineWidth = 8;
    c.beginPath(); c.moveTo(128, 236); c.bezierCurveTo(124, 190, 132, 150, 128, 120); c.stroke();
    c.fillStyle = '#2f6b3a';
    c.beginPath(); c.moveTo(126, 220); c.bezierCurveTo(70, 200, 58, 160, 66, 130); c.bezierCurveTo(96, 156, 116, 180, 126, 220); c.fill(); c.stroke();
    c.beginPath(); c.moveTo(130, 205); c.bezierCurveTo(186, 190, 196, 150, 190, 128); c.bezierCurveTo(160, 150, 140, 170, 130, 205); c.fill(); c.stroke();
    c.fillStyle = red;
    c.beginPath(); c.moveTo(128, 128); c.bezierCurveTo(80, 120, 70, 70, 84, 24); c.bezierCurveTo(100, 50, 112, 56, 128, 40);
    c.bezierCurveTo(144, 56, 156, 50, 172, 24); c.bezierCurveTo(186, 70, 176, 120, 128, 128); c.closePath(); c.fill(); c.stroke();
    c.lineWidth = 5; c.beginPath(); c.moveTo(128, 46); c.bezierCurveTo(118, 80, 118, 104, 128, 126); c.stroke();
  });
  // nazar boncuğu
  cell(1, 0, () => {
    const ring = (r, col) => { c.fillStyle = col; c.beginPath(); c.arc(128, 128, r, 0, Math.PI * 2); c.fill(); };
    ring(104, ink); ring(96, blue); ring(66, '#f4f1e8'); ring(48, light); ring(24, ink);
    c.fillStyle = '#ffffff'; c.beginPath(); c.arc(116, 114, 8, 0, Math.PI * 2); c.fill();
    c.strokeStyle = ink; c.lineWidth = 6; c.beginPath(); c.arc(128, 128, 112, 0, Math.PI * 2); c.stroke();
    for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; c.beginPath(); c.moveTo(128 + Math.cos(a) * 116, 128 + Math.sin(a) * 116); c.lineTo(128 + Math.cos(a) * 124, 128 + Math.sin(a) * 124); c.stroke(); }
  });
  // martı (gull over waves)
  cell(2, 0, () => {
    c.strokeStyle = ink; c.lineWidth = 9;
    c.beginPath(); c.moveTo(24, 110); c.bezierCurveTo(60, 60, 100, 70, 126, 116); c.bezierCurveTo(152, 70, 196, 60, 232, 110); c.stroke();
    c.fillStyle = ink; c.beginPath(); c.ellipse(128, 120, 16, 9, 0, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#e0a526'; c.beginPath(); c.moveTo(142, 120); c.lineTo(156, 124); c.lineTo(142, 127); c.fill();
    c.lineWidth = 6; c.strokeStyle = blue;
    for (let k = 0; k < 2; k++) { c.beginPath(); for (let x = 30; x <= 226; x += 4) { const y = 190 + k * 26 + Math.sin(x / 16 + k) * 8; if (x === 30) c.moveTo(x, y); else c.lineTo(x, y); } c.stroke(); }
  });
  // kurt (wolf head, geometric)
  cell(3, 0, () => {
    c.strokeStyle = ink; c.fillStyle = 'rgba(27,33,48,0.9)'; c.lineWidth = 7;
    c.beginPath(); c.moveTo(128, 236); c.lineTo(64, 150); c.lineTo(52, 40); c.lineTo(100, 92); c.lineTo(156, 92); c.lineTo(204, 40); c.lineTo(192, 150); c.closePath(); c.stroke();
    c.beginPath(); c.moveTo(128, 236); c.lineTo(104, 180); c.lineTo(128, 196); c.lineTo(152, 180); c.closePath(); c.fill();
    c.beginPath(); c.moveTo(64, 150); c.lineTo(104, 180); c.moveTo(192, 150); c.lineTo(152, 180); c.moveTo(100, 92); c.lineTo(128, 150); c.lineTo(156, 92); c.stroke();
    c.fillStyle = '#e0a526';
    c.beginPath(); c.moveTo(88, 128); c.lineTo(112, 122); c.lineTo(104, 136); c.fill();
    c.beginPath(); c.moveTo(168, 128); c.lineTo(144, 122); c.lineTo(152, 136); c.fill();
  });
  // "Anne" heart with banner
  cell(0, 1, () => {
    c.fillStyle = red; c.strokeStyle = ink; c.lineWidth = 8;
    c.beginPath(); c.moveTo(128, 226); c.bezierCurveTo(30, 160, 20, 90, 60, 60); c.bezierCurveTo(92, 38, 120, 56, 128, 82);
    c.bezierCurveTo(136, 56, 164, 38, 196, 60); c.bezierCurveTo(236, 90, 226, 160, 128, 226); c.fill(); c.stroke();
    c.fillStyle = '#f2ead8';
    c.beginPath(); c.moveTo(16, 112); c.lineTo(240, 112); c.lineTo(226, 136); c.lineTo(240, 160); c.lineTo(16, 160); c.lineTo(30, 136); c.closePath(); c.fill(); c.stroke();
    c.fillStyle = ink; c.font = 'italic 700 44px Georgia, serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('Anne', 128, 138);
  });
  // çapa (anchor + rope)
  cell(1, 1, () => {
    c.strokeStyle = ink; c.lineWidth = 12;
    c.beginPath(); c.arc(128, 44, 18, 0, Math.PI * 2); c.stroke();
    c.beginPath(); c.moveTo(128, 62); c.lineTo(128, 216); c.moveTo(84, 96); c.lineTo(172, 96); c.stroke();
    c.beginPath(); c.moveTo(48, 160); c.bezierCurveTo(56, 220, 110, 222, 128, 216); c.bezierCurveTo(146, 222, 200, 220, 208, 160); c.stroke();
    c.fillStyle = ink; c.beginPath(); c.moveTo(36, 168); c.lineTo(50, 140); c.lineTo(64, 170); c.fill(); c.beginPath(); c.moveTo(220, 168); c.lineTo(206, 140); c.lineTo(192, 170); c.fill();
    c.strokeStyle = '#8a5a30'; c.lineWidth = 6;
    c.beginPath(); c.moveTo(110, 40); c.bezierCurveTo(60, 70, 200, 120, 100, 150); c.bezierCurveTo(60, 170, 150, 190, 150, 200); c.stroke();
  });
  // Boğaz silüeti (2 cells wide): domes + minarets, tower, bridge, waves
  cell(2, 1, () => {
    c.fillStyle = ink; c.strokeStyle = ink;
    c.beginPath(); c.moveTo(0, 200);
    // mosque
    c.lineTo(40, 200); c.lineTo(40, 150); c.bezierCurveTo(40, 100, 120, 100, 120, 150); c.lineTo(120, 200); c.lineTo(140, 200);
    c.lineTo(140, 168); c.bezierCurveTo(140, 140, 176, 140, 176, 168); c.lineTo(176, 200);
    // tower
    c.lineTo(222, 200); c.lineTo(222, 96); c.lineTo(214, 96); c.lineTo(232, 56); c.lineTo(250, 96); c.lineTo(242, 96); c.lineTo(242, 200);
    c.lineTo(512, 200); c.lineTo(512, 214); c.lineTo(0, 214); c.closePath(); c.fill();
    for (const x of [24, 136]) { c.fillRect(x, 70, 8, 130); c.beginPath(); c.moveTo(x - 2, 72); c.lineTo(x + 4, 40); c.lineTo(x + 10, 72); c.fill(); }
    // bridge
    c.lineWidth = 6; c.fillRect(300, 70, 10, 130); c.fillRect(440, 70, 10, 130);
    c.beginPath(); c.moveTo(270, 160); c.lineTo(512, 160); c.stroke();
    c.lineWidth = 4; c.beginPath(); c.moveTo(262, 160); c.quadraticCurveTo(286, 130, 305, 72); c.quadraticCurveTo(375, 170, 445, 72); c.quadraticCurveTo(472, 130, 500, 160); c.stroke();
    c.lineWidth = 2; for (let x = 316; x < 440; x += 12) { const t = (x - 305) / 140, y = 72 + (1 - (2 * t - 1) ** 2) * 80; c.beginPath(); c.moveTo(x, y); c.lineTo(x, 160); c.stroke(); }
    // waves + sun
    c.strokeStyle = blue; c.lineWidth = 6;
    for (let k = 0; k < 2; k++) { c.beginPath(); for (let x = 6; x <= 506; x += 4) { const y = 228 + k * 14 + Math.sin(x / 14 + k * 2) * 5; if (x === 6) c.moveTo(x, y); else c.lineTo(x, y); } c.stroke(); }
    c.strokeStyle = red; c.lineWidth = 5; c.beginPath(); c.arc(380, 60, 26, Math.PI, 0); c.stroke();
  }, 2);
}
function inkTexture() {
  if (inkAtlas) return inkAtlas;
  const cv = document.createElement('canvas');
  cv.width = 1024; cv.height = 512;
  const c = cv.getContext('2d');
  c.clearRect(0, 0, 1024, 512);
  drawDesigns(c);
  inkAtlas = new THREE.CanvasTexture(cv);
  inkAtlas.colorSpace = THREE.SRGBColorSpace;
  inkAtlas.flipY = false;
  inkAtlas.generateMipmaps = true;
  inkAtlas.minFilter = THREE.LinearMipmapLinearFilter;
  return inkAtlas;
}
const _ja = new THREE.Vector3(), _jb = new THREE.Vector3(), _m4 = new THREE.Matrix4();
function jointBind(av, procBone, out) {
  for (let k = 0; k < av.count; k++) if (av.map[k] === procBone) { _m4.copy(av.IBM[k]).invert(); return out.setFromMatrixPosition(_m4); }
  return null;
}
const decalCache = new Map();
function buildDecals(av, tattoos) {
  const key = (av.key || av.id) + '|' + TATTOO_SLOTS.map((t) => tattoos[t.id] || '').join(',');
  if (decalCache.has(key)) return decalCache.get(key);
  const g = av.geometry, P = g.attributes.position.array, N = g.attributes.normal, uv = g.attributes.uv, I = g.index.array;
  const SI = g.attributes.skinIndex.array, SW = g.attributes.skinWeight.array;
  const uvn = uv.normalized ? 1 / 65535 : 1, swn = g.attributes.skinWeight.normalized ? 1 / 255 : 1;
  const pos = [], nor = [], tuv = [], buv = [], cell = [], si = [], sw = [];
  const cen = new THREE.Vector3(), axis = new THREE.Vector3(), dir = new THREE.Vector3(), side = new THREE.Vector3();
  const pa = new THREE.Vector3(), pb = new THREE.Vector3(), pc = new THREE.Vector3(), fn = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
  for (const slot of TATTOO_SLOTS) {
    const did = tattoos[slot.id];
    const des = did && TATTOO_DESIGNS.find((d) => d.id === did);
    if (!des) continue;
    if (!jointBind(av, slot.a, _ja) || !jointBind(av, slot.b, _jb)) continue;
    cen.copy(_ja).lerp(_jb, slot.t);
    if (slot.off) cen.x += slot.off[0] * (1), cen.y += slot.off[1], cen.z += slot.off[2];
    if (slot.up) axis.set(0, 1, 0); else axis.copy(_ja).sub(_jb).normalize();      // design "up" = toward the shoulder
    dir.set(slot.dir[0], slot.dir[1], slot.dir[2]).normalize();
    dir.addScaledVector(axis, -dir.dot(axis)).normalize();
    side.crossVectors(axis, dir).normalize();                                      // design "right"
    const h = slot.size, w = h * des.cell[2];
    const cx = des.cell[0] / 4, cy = des.cell[1] / 2, cw = des.cell[2] / 4, ch = 1 / 2;
    for (let i = 0; i < av.data.headStart; i += 3) {
      const a = I[i], b = I[i + 1], c = I[i + 2];
      pa.fromArray(P, a * 3); pb.fromArray(P, b * 3); pc.fromArray(P, c * 3);
      e1.subVectors(pb, pa); e2.subVectors(pc, pa); fn.crossVectors(e1, e2);
      const fl = fn.length(); if (fl < 1e-10) continue;
      fn.multiplyScalar(1 / fl);
      if (fn.dot(dir) < 0.2) continue;
      let inside = false, near = true;
      for (const p of [pa, pb, pc]) {
        _v.subVectors(p, cen);
        const dd = _v.dot(dir), u = _v.dot(side) / w + 0.5, v = _v.dot(axis) / h + 0.5;
        if (dd < -0.02 || dd > 0.2) { near = false; break; }
        if (u > -0.05 && u < 1.05 && v > -0.05 && v < 1.05) inside = true;
      }
      if (!near || !inside) continue;
      for (const vi of [a, b, c]) {
        _v.set(P[vi * 3] - cen.x, P[vi * 3 + 1] - cen.y, P[vi * 3 + 2] - cen.z);
        pos.push(P[vi * 3], P[vi * 3 + 1], P[vi * 3 + 2]);
        nor.push(N.getX(vi), N.getY(vi), N.getZ(vi));
        tuv.push(_v.dot(side) / w + 0.5, 1 - (_v.dot(axis) / h + 0.5));
        buv.push(uv.array[vi * 2] * uvn, uv.array[vi * 2 + 1] * uvn);
        cell.push(cx, cy, cw, ch);
        si.push(SI[vi * 4], SI[vi * 4 + 1], SI[vi * 4 + 2], SI[vi * 4 + 3]);
        sw.push(SW[vi * 4] * swn, SW[vi * 4 + 1] * swn, SW[vi * 4 + 2] * swn, SW[vi * 4 + 3] * swn);
      }
    }
  }
  let geo = null;
  if (pos.length) {
    geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setAttribute('tuv', new THREE.Float32BufferAttribute(tuv, 2));
    geo.setAttribute('buv', new THREE.Float32BufferAttribute(buv, 2));
    geo.setAttribute('tcell', new THREE.Float32BufferAttribute(cell, 4));
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 1.25);
  }
  if (decalCache.size > 6) { const k0 = decalCache.keys().next().value; const g0 = decalCache.get(k0); if (g0) g0.dispose(); decalCache.delete(k0); }
  decalCache.set(key, geo);
  return geo;
}
function makeInkMaterial(lambert, bodyMap, skinHex) {
  const m = lambert ? new THREE.MeshLambertMaterial({ transparent: true }) : new THREE.MeshStandardMaterial({ transparent: true, roughness: 0.75, metalness: 0 });
  m.name = 'tattoo';
  m.depthWrite = false;
  m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -4;
  const sk = new THREE.Color(skinHex);
  const u = { uInk: { value: inkTexture() }, uBody: { value: bodyMap }, uSkin: { value: new THREE.Vector3(sk.r, sk.g, sk.b) } };
  m.userData.u = u;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 tuv; attribute vec2 buv; attribute vec4 tcell; varying vec2 vTuv; varying vec2 vBuv; varying vec4 vCell;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTuv = tuv; vBuv = buv; vCell = tcell;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vTuv; varying vec2 vBuv; varying vec4 vCell; uniform sampler2D uInk; uniform sampler2D uBody; uniform vec3 uSkin;')
      .replace('#include <color_fragment>', `#include <color_fragment>
      {
        if (vTuv.x < 0.0 || vTuv.x > 1.0 || vTuv.y < 0.0 || vTuv.y > 1.0) discard;
        vec4 ink = texture2D(uInk, vCell.xy + vTuv * vCell.zw);
        vec3 bc = texture2D(uBody, vBuv).rgb;
        // skin test in (approx.) gamma space: chroma close to the avatar's skin tone, sane brightness
        vec3 gb = sqrt(max(bc, vec3(0.0))), gs = sqrt(max(uSkin, vec3(0.0)));
        float lb = dot(gb, vec3(0.3333)), ls = dot(gs, vec3(0.3333));
        vec3 cb = gb / max(lb, 1e-3), cs = gs / max(ls, 1e-3);
        float rl = lb / max(ls, 1e-3);
        float skinish = (1.0 - smoothstep(0.14, 0.27, distance(cb, cs))) * smoothstep(0.5, 0.7, rl) * (1.0 - smoothstep(2.3, 3.0, rl)) * step(gb.b, gb.r);
        diffuseColor.rgb = bc * mix(vec3(1.0), ink.rgb * 1.15, 0.9);
        diffuseColor.a = ink.a * skinish * 0.94;
        if (diffuseColor.a < 0.02) discard;
      }`);
  };
  m.customProgramCacheKey = () => 'lodos-tattoo';
  return m;
}

// ------------------------------------------------------------------------------------------------ styler
export function createStyler(game) {
  const tracked = new Set();
  const stats = { builds: 0, paints: 0, tris: 0 };
  const lambert = () => !!(game && game.quality && game.quality.lambert);
  const safe = (fn) => { try { return fn(); } catch (err) { if (game && game._report) game._report('characters', 'charStyle', err); return undefined; } };

  function clear(ch) {
    const st = ch._styleState;
    if (!st) return;
    if (st.group && st.group.parent) st.group.parent.remove(st.group);
    if (st.decal && st.decal.parent) st.decal.parent.remove(st.decal);
    for (const m of st.mats) m.dispose();
    if (st.headMesh && st.origMat && st.headMesh.material !== st.origMat) st.headMesh.material = st.origMat;
    if (st.paintMat) st.paintMat.dispose();
    releasePaint(st.paint);
    ch._styleState = null;
  }

  function build(ch) {
    clear(ch);
    const style = ch._style, skin = ch.skin;
    const st = { skin, key: style ? styleKey(style) : '', group: null, decal: null, mats: [], headMesh: null, origMat: null, paintMat: null, paint: null, headK: -1, headAv: null, shapeRef: null };
    ch._styleState = st;
    if (!style || !skin || !skin.meshes || !skin.meshes.length || !skin.avatars) return;
    const headAv = skin.avatars[skin.avatars.length - 1], headMesh = skin.meshes[skin.meshes.length - 1];
    const bodyAv = skin.avatars[0], bodyMesh = skin.meshes[0];
    if (!headAv || !headAv.geometry || !headMesh) return;
    const A = analyzeHead(headAv);
    const lam = lambert();
    const col = HAIR_COLORS.find((c) => c.id === style.color);
    // head paint (hair → scalp, colour, beard paint)
    if (!isPlain(style)) {
      const map = headMesh.material && headMesh.material.map;
      const paint = paintHead(A, map, style, col && col.hex != null ? col.hex : null);
      if (paint) {
        stats.paints++;
        st.paint = paint; st.headMesh = headMesh; st.origMat = headMesh.material;
        st.paintMat = headMesh.material.clone(); st.paintMat.map = paint.tex;
        headMesh.material = st.paintMat;
      }
    }
    const hairHex = col && col.hex != null ? col.hex : (st.paint ? (Math.min(255, st.paint.hairRef[0] | 0) << 16) | (Math.min(255, st.paint.hairRef[1] | 0) << 8) | Math.min(255, st.paint.hairRef[2] | 0) : 0x3b2618);
    // shells on the head bone
    const hg = shellGeo(A, 'hair', style.hair), bg = shellGeo(A, 'beard', style.beard);
    if (hg || bg) {
      let hk = -1;
      for (let k = 0; k < headAv.count; k++) if (headAv.map[k] === BONE.HEAD) { hk = k; break; }
      const bone = ch.model && ch.model.bones && ch.model.bones[BONE.HEAD];
      if (hk >= 0 && bone) {
        const grp = new THREE.Group();
        grp.name = 'char-style';
        grp.matrixAutoUpdate = false;
        grp.matrix.copy(headAv.Y[hk]);
        st.headK = hk; st.headAv = headAv;
        const dark = (h, k) => { const c = new THREE.Color(h); return c.multiplyScalar(k); };
        const nat = !(col && col.hex != null);
        if (hg) { const m = makeHairMaterial(lam, dark(hairHex, nat ? 1.2 : 1.15), style.hair === 'kivircik'); st.mats.push(m); const mesh = new THREE.Mesh(hg, m); mesh.castShadow = true; mesh.frustumCulled = false; mesh.name = 'hair'; grp.add(mesh); stats.tris += hg.index.count / 3; }
        if (bg) { const m = makeHairMaterial(lam, dark(hairHex, nat ? 1.1 : 1.05), false); st.mats.push(m); const mesh = new THREE.Mesh(bg, m); mesh.frustumCulled = false; mesh.name = 'beard'; grp.add(mesh); }
        bone.add(grp);
        st.group = grp;
      }
    }
    // tattoos
    if (bodyAv && bodyMesh && bodyMesh.skeleton && Object.keys(style.tattoos).length) {
      const dg = buildDecals(bodyAv, style.tattoos);
      if (dg) {
        const colors = bodyAv.data && bodyAv.data.colors;
        const m = makeInkMaterial(lam, bodyMesh.material.map, colors ? colors.skin : 0xc89a7a);
        st.mats.push(m);
        const mesh = new THREE.SkinnedMesh(dg, m);
        mesh.bind(bodyMesh.skeleton, bodyMesh.bindMatrix);
        mesh.frustumCulled = false; mesh.renderOrder = 2; mesh.name = 'tattoos';
        bodyMesh.parent.add(mesh);
        st.decal = mesh;
      }
    }
    stats.builds++;
    sync(ch);
  }

  function sync(ch) {
    const st = ch._styleState, skin = ch.skin;
    if (!st || !skin) return;
    const vis = skin.near !== false && !skin._disposed && !!(skin.meshes[0] && skin.meshes[0].visible);
    if (st.group) {
      st.group.visible = vis;
      // body shape (skin.setShape) can replace the head bone matrix
      const part = skin._parts && skin._parts[skin._parts.length - 1];
      const Y = part && part.skel && part.skel.shapeY && part.skel.shapeY[st.headK];
      const want = Y || st.headAv.Y[st.headK];
      if (want !== st.shapeRef) { st.shapeRef = want; st.group.matrix.copy(want); st.group.matrixWorldNeedsUpdate = true; }
    }
    if (st.decal) st.decal.visible = vis;
  }

  return {
    stats,
    apply(ch, style) {
      if (!ch) return;
      ch._style = style ? normalizeStyle(style) : null;
      ch._styleKey = ch._style ? styleKey(ch._style) : '';
      tracked.add(ch);
      safe(() => build(ch));
    },
    refresh(ch) { if (ch && tracked.has(ch)) safe(() => build(ch)); },
    release(ch) { if (!ch) return; safe(() => clear(ch)); tracked.delete(ch); ch._style = null; ch._styleKey = ''; },
    update() {
      for (const ch of tracked) {
        if (ch._disposed) { safe(() => clear(ch)); tracked.delete(ch); continue; }
        const st = ch._styleState;
        if (!st || st.skin !== ch.skin || st.key !== ch._styleKey) { safe(() => build(ch)); continue; }      // no per-frame strings
        sync(ch);
      }
    },
    dispose() { for (const ch of tracked) safe(() => clear(ch)); tracked.clear(); },
  };
}
