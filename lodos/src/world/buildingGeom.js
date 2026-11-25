// Building geometry: a growable merged-mesh writer and the per-style generators of an Istanbul cityscape. Everything is
// written in building-local space (front = +Z, see layout.js) and transformed by the writer. No three.js objects here;
// buildings.js turns writers into BufferGeometry.
//
// API: new MeshWriter(photo)   photo = photographic surface arrays are available (see buildingAtlas.js)
//        .place(x, z, yaw, seed) · counts nv / ni · typed arrays pos, nrm (int8), uv, suv, col (uint8 linear), fx, idx
//      genBuilding(W, b, detail, ctx?)
//                                  detail = true: full near mesh; 'mid': the near mesh without balconies, signs, awnings,
//                                  AC units, dishes, water tanks, chimneys, roof plant and parapet insides (mid LOD,
//                                  core/lod.js); false: far LOD shell (same silhouette, a few quads)
//                                  ctx (optional, from buildings.js — everything derived from layout data):
//                                    { zone: district key ('beyoglu', 'fatih', …) | null, adj: bitmask of faces that
//                                      touch a neighbour (bit s = face s, 0 front, 1 +X, 2 back, 3 −X), water: face that
//                                      looks onto the sea or −1, pal / lay: small ints picked so that neighbours differ
//                                      (palette index / facade layout variant) }
//                                  → null | collider parts of composite / site variants (see buildingVariety.js)
//                                  ctx.v / ctx.eb (variety plan, extra floors) and ctx.hide (far: party walls covered by a
//                                  taller neighbour) come from buildings.js buildingContexts.
//      genSub(W, sb, det, sctx)    a sub-building of a composite variant;  GH = helpers shared with buildingVariety.js
//      MeshWriter.place(x, z, yaw, seed, age = 0)   age 0..1 → fx.y = seed + age·0.45 (weathering in the shader)
//      colliderHeight(b)           height of the static box that represents the building
//
// Architecture (wave 3 redesign — "Istanbul, built by an art team"):
//   apartment   1960s–90s apartman: concrete frame + muted plaster, recessed ground floor under a full-width overhang
//               (çıkma) or a projecting centre / corner bay (cumba), balcony bands (railings with laundry / plants /
//               dishes, glazed-in aluminium, solid parapets — varied per flat in the shader), stair core with
//               half-landing windows above the entrance, ground-floor shops (bakkal, eczane, kuaför, emlak, büfe … with
//               sign boards, awnings, rolled kepenk shutters), side walls blank where a neighbour abuts (party walls),
//               flat roofs with stair house, water tanks, chimney stacks, satellite dishes, penthouse terraces, or tile hips.
//   gecekondu   (apartment in industrial districts, ≤ 4 floors): unfinished brick infill in a concrete frame, rebar
//               stubs, a corrugated lean-to, tanks.
//   oldtown     Ottoman timber house (clapboard painted in aşı-boyası red / ochre / grey …, stone ground floor, every
//               upper floor oversailing the one below, cumba with kafes lattice, wide eaves) or a 19th-century Pera
//               masonry block (rusticated ground floor with arched shops, pilasters, arched windows with pediments,
//               iron balconies, a deep moulded cornice, stone or red-brick), chosen by district + seed.
//   shop        Pera block with arched shopfronts and signs (POI shops keep their ground floor for buildingShopfronts).
//   villa       wooden köşk / yalı (on the Bosphorus shore: waterfront mansion with a central cumba, wide eaves) or a
//               modern stucco villa.
//   tower       Levent / Maslak: podium with retail + tower (setback tiers), curtain walls, varied crowns (spire,
//               slanted top, lit fin crown, helipad, stepped).
//   office, hotel, warehouse (gable or brick sawtooth factory), workshop, civic.
// Variety (CTX.v, buildingVariety.js): district palettes (palPick), apartments with window rhythms, ground floors (shops,
//   café with pavement tables + parasols, glass storefront, garages, lobby hall, flats), balcony types (classic, full
//   bands, French balconies, corner balconies wrapping round), cladding (photo plaster / concrete / brick / stone plinth,
//   mosaic-tile or ceramic-panel spandrel bands, glazed fronts), 1–2 stepped setback storeys, roofs (flat with varied
//   parapets, rooftop extensions, mansards with dormers, gables, hips); Pera blocks with mansard / gable / balustraded
//   flat roofs; timber houses hip ↔ gable. Without ctx.v every generator behaves as before.
// Vertex attributes: uv = facade cell coordinates (bay, floor) or tile uv; suv = surface uv in tile repeats (real scale);
//   fx = (tile layer + 1000 × (family size − 1), per-building hash seed, lit: ≥ 0 lit-window fraction (+2 on residential
//         tiles: rolling shutters / TV flicker) | −1 sign glowing at night | −2 always glowing, photographic surface slot or −1).
import { TILES as T, SIGNS, SLOT_SIZE } from './buildingAtlas.js';
import { zonePal, genVariant } from './buildingVariety.js';

const C = (hex) => { const n = parseInt(hex.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255].map((v) => { const c = v / 255; return Math.round(255 * (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4))); }); };
/** Moody pass: weathered paint — 30 % towards grey, no candy pinks / lilacs (blue never above the red-green mean), a
 *  touch darker. Linear 0..255 in and out. Applied to every wall palette (here and the district palettes, buildingVariety). */
function mute(c) {
  const y = c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
  let r = y + (c[0] - y) * 0.7, g = y + (c[1] - y) * 0.7, b = y + (c[2] - y) * 0.7;
  const m = (r + g) / 2; if (b > m && r > g) b = m + (b - m) * 0.4;
  return [Math.round(r * 0.95), Math.round(g * 0.95), Math.round(Math.min(b, 255) * 0.95)];
}
const CM = (hex) => mute(C(hex));
const PAL = {
  apt: ['#d9c7b0', '#e3cfa8', '#d8b8b0', '#bfc8b4', '#d8d2c4', '#e6d3c0', '#b8b2a6', '#cdb49a', '#c9d3d8', '#c7ccd0', '#e0c9b6', '#cfae96', '#ebe6dc', '#b9a690', '#d2c0c8', '#d6c2a4'].map(CM),
  mas: ['#e8dcc4', '#dcc9a8', '#d9b89a', '#cbbfae', '#e2d6c0', '#c9b8a0', '#d8c4b4', '#bcb3a5', '#e6d8b8', '#cfc0a8', '#d6cfc2', '#e0c6a8'].map(CM),
  wood: ['#a44c3a', '#c8964f', '#d6b765', '#b5b0a5', '#a7b894', '#a5b8c2', '#e8dcbc', '#b06a48', '#dcaaa0', '#9a7a5e', '#efe9dc', '#98a580'].map(CM),
  roof: ['#9a523c', '#8a4a38', '#a8634a', '#74443a', '#8e6656', '#5e463e'].map(C),
  glass: ['#b4c4cf', '#a9c2c0', '#c3ccd3', '#c8b8a2', '#9fb3c4', '#b8d0d0', '#d2d8dc', '#8fa6ad', '#bccab8', '#a3abb3'].map(C),
  office: ['#e6e0d4', '#d9d4c8', '#cfd6da', '#e9dcc4', '#c9c2b4', '#f0ece4', '#bdb9b2'].map(CM),
  hotel: ['#fbf8f2', '#f6ecd8', '#f4dcc8', '#eef2f4', '#f9e9c9'].map(CM),
  villa: ['#fbf9f4', '#f4ecdc', '#f2dfd0', '#f8f0d8', '#eef0ea'].map(CM),
  metal: ['#9aa7b0', '#7f97a8', '#a8b0a0', '#a46a4a', '#c9c2b0', '#5f7f8f', '#8a9a7a', '#b9b9b4'].map(C),
  work: ['#d8d0c0', '#c9bfae', '#b8c0c0', '#d9c8a8', '#c0a890', '#e0dcd0'].map(CM),
  neon: ['#ff3b6b', '#35e0ff', '#ffd23f', '#7dff6a', '#ff8a2a', '#c77dff', '#ffffff'].map(C),
  led: ['#fff4e0', '#e8f4ff', '#ffe2b0', '#d8fff8', '#ffffff'].map(C),
  flat: ['#a9a59c', '#8f8b84', '#b7b2a6', '#77736e', '#a39a8e', '#9a8f86'].map(C),
};
const WHITE = [255, 255, 255], ROOFGREY = C('#a9a59c'), METALROOF = C('#b4b8ba'), STONE = C('#f0e8d6'), DARKC = C('#3a3d42'), LIGHTM = C('#d9dcde'), RED = C('#ff2a1a');
const SURF = {
  plaster: [T.PLASTER, 0, 0], old: [T.PLASTER, 1, 0], brick: [T.PLASTER, 2, 1], roof: [T.ROOFTILE, 3, 1], metal: [T.CORR, 4, 0],
  block: [T.CONCRETE, 5, 0], conc: [T.CONCRETE, 6, 0], stone: [T.STONE, 7, 0], wood: [T.CLAP, 8, 0],
};
const LIT = new Map([[T.SHOP, 0.9], [T.MAS_G, 0.8], [T.HOTEL_G, 1], [T.CW_G, 1], [T.OFF_G, 0.85], [T.CIV_D, 1], [T.APT_E, 0.8], [T.WOOD_G, 0.45], [T.ROLL, 0.3],
  [T.WH, 0.3], [T.WS, 0.4], [T.FACT, 0.35], [T.STAIR, 0.75], [T.BAL, 0.5], [T.SAW, 0.3]]);

const RESI = new Set([T.APT_W, T.APT_D, T.APT_L, T.APT_S, T.APT_R, T.GEC_W]);

// ---------------------------------------------------------------- writer
export class MeshWriter {
  constructor(photo = false, cap = 1024) {
    this.photo = photo; this.cap = cap; this.icap = cap * 2; this.nv = 0; this.ni = 0;
    this.pos = new Float32Array(cap * 3); this.nrm = new Int8Array(cap * 3); this.uv = new Float32Array(cap * 2); this.suv = new Float32Array(cap * 2);
    this.col = new Uint8Array(cap * 3); this.fx = new Float32Array(cap * 4); this.idx = new Uint32Array(this.icap);
    this.ox = 0; this.oz = 0; this.c = 1; this.s = 0; this.seed = 0; this.su = 0; this.age = 0;
    this.layer = 0; this.rgb = WHITE; this.lit = 0; this.slot = -1; this.own = 1;
  }
  place(x, z, yaw, seed, age = 0) { this.ox = x; this.oz = z; this.c = Math.cos(yaw); this.s = Math.sin(yaw); this.seed = (seed >>> 0) % 251; this.su = (seed >>> 0) % 17; this.age = Math.min(0.45, Math.max(0, age * 0.45)); }
  _grow() {
    const cap = this.cap * 2, g = (a, n, K) => { const b = new K(n); b.set(a); return b; };
    this.pos = g(this.pos, cap * 3, Float32Array); this.nrm = g(this.nrm, cap * 3, Int8Array); this.uv = g(this.uv, cap * 2, Float32Array);
    this.suv = g(this.suv, cap * 2, Float32Array); this.col = g(this.col, cap * 3, Uint8Array); this.fx = g(this.fx, cap * 4, Float32Array);
    this.cap = cap;
  }
  /** Facade / decal tile (a family of n variants is picked per cell in the shader). kind = SURF key whose photographic
   *  slot backs the wall areas of the tile (or null). */
  fac(tile, rgb, lit, kind) {
    this.layer = tile.layer + 1000 * ((tile.n || 1) - 1); this.lit = lit === undefined ? (LIT.get(tile) ?? 0.55) : lit; this.rgb = rgb; this.slot = -1; this._sz = tile.bw || 3;
    if (this.lit >= 0 && RESI.has(tile)) this.lit += 2;                 // residential: rolling shutters + TV flicker in the shader
    if (kind && this.photo) { const s = SURF[kind]; this.slot = s[1]; if (s[2]) this.rgb = lighten(rgb); }
    return this;
  }
  /** Plain surface (wall, roof, slab). */
  surf(kind, rgb) {
    if (typeof kind === 'object' && kind) return this.fac(kind, rgb, 0, null);       // a tile used as a plain surface
    const s = SURF[kind]; this.lit = 0;
    if (this.photo) { this.layer = T.BLANK.layer; this.slot = s[1]; this.rgb = s[2] ? lighten(rgb) : rgb; }
    else { this.layer = s[0].layer; this.slot = -1; this.rgb = rgb; this._sz = s[0].bw; }
    return this;
  }
  _v(x, y, z, nx, ny, nz, u, v, su, sv) {
    if (this.nv >= this.cap) this._grow();
    const i = this.nv++, c = this.c, s = this.s;
    this.pos[i * 3] = this.ox + x * c + z * s; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = this.oz - x * s + z * c;
    this.nrm[i * 3] = Math.round((nx * c + nz * s) * 127); this.nrm[i * 3 + 1] = Math.round(ny * 127); this.nrm[i * 3 + 2] = Math.round((-nx * s + nz * c) * 127);
    this.uv[i * 2] = u; this.uv[i * 2 + 1] = v; this.suv[i * 2] = su; this.suv[i * 2 + 1] = sv;
    this.col[i * 3] = this.rgb[0]; this.col[i * 3 + 1] = this.rgb[1]; this.col[i * 3 + 2] = this.rgb[2];
    this.fx[i * 4] = this.layer; this.fx[i * 4 + 1] = this.seed + this.age; this.fx[i * 4 + 2] = this.lit; this.fx[i * 4 + 3] = this.slot;
    return i;
  }
  /** Quad p0..p3 counter-clockwise seen from outside; uv per corner; pass uv = null to use the surface uv. */
  quad(x0, y0, z0, x1, y1, z1, x2, y2, z2, x3, y3, z3, u0, v0, u1, v1, u2, v2, u3, v3, tri) {
    let ex = x1 - x0, ey = y1 - y0, ez = z1 - z0; const fx = x3 - x0, fy = y3 - y0, fz = z3 - z0;
    let nx = ey * fz - ez * fy, ny = ez * fx - ex * fz, nz = ex * fy - ey * fx;
    const nl = Math.hypot(nx, ny, nz) || 1, el = Math.hypot(ex, ey, ez) || 1;
    nx /= nl; ny /= nl; nz /= nl; ex /= el; ey /= el; ez /= el;
    const gx = ny * ez - nz * ey, gy = nz * ex - nx * ez, gz = nx * ey - ny * ex;     // n × e1 (up the surface)
    const k = 1 / (this.slot >= 0 ? SLOT_SIZE[this.slot] : (this._sz || 3)), wall = Math.abs(ny) < 0.5;
    const ou = this.su * 0.37, ov = wall ? y0 : 0;
    if (this.nv + 4 > this.cap) this._grow();
    if (this.ni + 6 > this.icap) { this.icap *= 2; const b = new Uint32Array(this.icap); b.set(this.idx); this.idx = b; }
    const P = _P, U = _U, n = tri ? 3 : 4, a = this.nv;
    P[0] = x0; P[1] = y0; P[2] = z0; P[3] = x1; P[4] = y1; P[5] = z1; P[6] = x2; P[7] = y2; P[8] = z2; P[9] = x3; P[10] = y3; P[11] = z3;
    U[0] = u0; U[1] = v0; U[2] = u1; U[3] = v1; U[4] = u2; U[5] = v2; U[6] = u3; U[7] = v3;
    const plain = u0 === undefined;
    for (let i = 0; i < n; i++) {
      const dx = P[i * 3] - x0, dy = P[i * 3 + 1] - y0, dz = P[i * 3 + 2] - z0;
      const su = (dx * ex + dy * ey + dz * ez) * k + ou, sv = (dx * gx + dy * gy + dz * gz + ov) * k;
      this._v(P[i * 3], P[i * 3 + 1], P[i * 3 + 2], nx, ny, nz, plain ? su : U[i * 2], plain ? sv : U[i * 2 + 1], su, sv);
    }
    const I = this.idx; let j = this.ni;
    I[j++] = a; I[j++] = a + 1; I[j++] = a + 2;
    if (!tri) { I[j++] = a; I[j++] = a + 2; I[j++] = a + 3; }
    this.ni = j;
  }
  tri(x0, y0, z0, x1, y1, z1, x2, y2, z2) { this.quad(x0, y0, z0, x1, y1, z1, x2, y2, z2, x2, y2, z2, undefined, 0, 0, 0, 0, 0, 0, 0, true); }
  /** Vertical quad from A (left, seen from outside) to B. */
  wall(ax, az, bx, bz, y0, y1, u0, u1, v0, v1) { this.quad(ax, y0, az, bx, y0, bz, bx, y1, bz, ax, y1, az, u0, v0, u1, v0, u1, v1, u0, v1); }
  top(x0, x1, z0, z1, y) { this.quad(x0, y, z0, x0, y, z1, x1, y, z1, x1, y, z0); }
  bottom(x0, x1, z0, z1, y) { this.quad(x0, y, z0, x1, y, z0, x1, y, z1, x0, y, z1); }
  /** Axis-aligned box. skip: 1 = no bottom, 2 = no top. */
  box(x0, x1, y0, y1, z0, z1, skip = 1) {
    this.wall(x0, z1, x1, z1, y0, y1); this.wall(x1, z1, x1, z0, y0, y1); this.wall(x1, z0, x0, z0, y0, y1); this.wall(x0, z0, x0, z1, y0, y1);
    if (!(skip & 2)) this.top(x0, x1, z0, z1, y1);
    if (!(skip & 1)) this.bottom(x0, x1, z0, z1, y0);
  }
}
const _P = new Float32Array(12), _U = new Array(8);
const _l = [0, 0, 0];
let MID = false;                   // genBuilding(…, 'mid'): skip the small details below
let HIDE = 0;                      // far shells: faces (bit s) fully covered by a taller neighbour (ctx.hide) are not written
function lighten(c) { _l[0] = 255 - (255 - c[0]) * 0.25; _l[1] = 255 - (255 - c[1]) * 0.25; _l[2] = 255 - (255 - c[2]) * 0.25; return [_l[0] | 0, _l[1] | 0, _l[2] | 0]; }
function shade(c, k) { return [Math.min(255, c[0] * k) | 0, Math.min(255, c[1] * k) | 0, Math.min(255, c[2] * k) | 0]; }
/** Small per-building colour jitter (linear rgb) so two buildings of one palette entry never match exactly. */
function jitter(c) { const k = 0.93 + R() * 0.12, w = (R() - 0.5) * 0.06; return [Math.min(255, c[0] * k * (1 + w)) | 0, Math.min(255, c[1] * k) | 0, Math.min(255, c[2] * k * (1 - w)) | 0]; }

// ---------------------------------------------------------------- helpers
let _s = 1;
const seedR = (s) => { _s = s >>> 0; };
const R = () => { _s = (_s + 0x6d2b79f5) >>> 0; let t = _s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (a) => a[(R() * a.length) | 0];
const bays = (len, bw) => Math.max(1, Math.round(len / bw));
const WOOD_GW = { layer: T.WOOD_G.layer, bw: 2.8, n: 1 }, WOOD_GD = { layer: T.WOOD_G.layer + 1, bw: 2.8, n: 1 };   // window / door of the family
const NOCTX = { zone: null, adj: 0, water: -1, pal: -1, lay: -1 };
let CTX = NOCTX;
/** Palette entry: the neighbour-aware index from ctx when given, else seeded. */
const palPick = (a0) => { const a = zonePal(a0, CTX.zone) || a0; return CTX.pal >= 0 ? a[CTX.pal % a.length] : pick(a); };

/** Face s of a rect (0 front +Z, 1 +X, 2 back, 3 −X): centre p, tangent t (viewer's left → right), outward n, half length hl. */
const F = { tx: 1, tz: 0, nx: 0, nz: 1, px: 0, pz: 0, hl: 1, s: 0 };
function face(s, hw, hd, cx = 0, cz = 0) {
  F.s = s;
  F.tx = s === 0 ? 1 : s === 2 ? -1 : 0; F.tz = s === 1 ? -1 : s === 3 ? 1 : 0;
  F.nx = -F.tz; F.nz = F.tx; F.hl = s & 1 ? hd : hw;
  const off = s & 1 ? hw : hd;
  F.px = cx + F.nx * off; F.pz = cz + F.nz * off;
  return F;
}
/** Quad parallel to the current face, n metres in front of it. */
function fq(W, u0, u1, y0, y1, n, U0, U1, V0, V1) {
  const ax = F.px + F.tx * u0 + F.nx * n, az = F.pz + F.tz * u0 + F.nz * n, bx = F.px + F.tx * u1 + F.nx * n, bz = F.pz + F.tz * u1 + F.nz * n;
  W.wall(ax, az, bx, bz, y0, y1, U0, U1, V0, V1);
}
function fbox(W, u0, u1, y0, y1, n0, n1, skip = 1) {
  const ax = F.px + F.tx * u0 + F.nx * n0, az = F.pz + F.tz * u0 + F.nz * n0, bx = F.px + F.tx * u1 + F.nx * n1, bz = F.pz + F.tz * u1 + F.nz * n1;
  W.box(Math.min(ax, bx), Math.max(ax, bx), y0, y1, Math.min(az, bz), Math.max(az, bz), skip);
}
/** Arbitrary quad in face space (u, y, n) ×4, counter-clockwise seen from outside. */
const _fp = new Array(12);
function fquad(W, a, U) {
  for (let i = 0; i < 4; i++) { _fp[i * 3] = F.px + F.tx * a[i * 3] + F.nx * a[i * 3 + 2]; _fp[i * 3 + 1] = a[i * 3 + 1]; _fp[i * 3 + 2] = F.pz + F.tz * a[i * 3] + F.nz * a[i * 3 + 2]; }
  const p = _fp;
  if (U) W.quad(p[0], p[1], p[2], p[3], p[4], p[5], p[6], p[7], p[8], p[9], p[10], p[11], U[0], U[1], U[2], U[3], U[4], U[5], U[6], U[7]);
  else W.quad(p[0], p[1], p[2], p[3], p[4], p[5], p[6], p[7], p[8], p[9], p[10], p[11]);
}
/** Four facade walls of a rect prism; tiles = one tile or [front, right, back, left]; nv floors starting at cell row v0. */
function ring(W, cx, cz, hw, hd, y0, y1, tiles, nv, v0, rgb, lit, kind) {
  for (let s = 0; s < 4; s++) {
    if (HIDE & (1 << s) && !cx && !cz && !y0) continue;
    face(s, hw, hd, cx, cz);
    const t = tiles.length ? tiles[s] : tiles, nb = bays(F.hl * 2, t.bw);
    W.fac(t, rgb, lit, kind); fq(W, -F.hl, F.hl, y0, y1, 0, s * 40, s * 40 + nb, v0, v0 + nv);
  }
}
/** Current face as columns: cols = [tile, …] (equal widths over [u0, u1]); runs of one tile are one quad. */
function columns(W, cols, u0, u1, y0, y1, v0, nv, n, rgb, kind, uo = 0, lit) {
  const nb = cols.length, bw = (u1 - u0) / nb; let i0 = 0;
  for (let i = 1; i <= nb; i++) {
    if (i < nb && cols[i] === cols[i0]) continue;
    W.fac(cols[i0], rgb, lit, kind); fq(W, u0 + i0 * bw, u0 + i * bw, y0, y1, n, F.s * 40 + uo + i0, F.s * 40 + uo + i, v0, v0 + nv);
    i0 = i;
  }
}
/** Flat roof slab + (det) a parapet with coping (outer face carries the wall surface, inner faces + top for aerial views). */
function flatTop(W, cx, cz, hw, hd, y, ph, roofRgb, kind, rgb, det) {
  W.surf('conc', roofRgb); W.top(cx - hw, cx + hw, cz - hd, cz + hd, y);
  if (!det || ph <= 0) return;
  W.surf(kind, rgb); const t = 0.25, y1 = y + ph;
  for (let s = 0; s < 4; s++) { face(s, hw, hd, cx, cz); fq(W, -F.hl, F.hl, y, y1, 0); }
  if (MID) return;
  W.surf(kind, shade(rgb, 0.88));
  for (let s = 0; s < 4; s++) { face(s, hw - t, hd - t, cx, cz); fq(W, F.hl, -F.hl, y, y1, 0); }
  W.surf(kind, shade(rgb, 1.05));
  W.top(cx - hw, cx + hw, cz + hd - t, cz + hd, y1); W.top(cx - hw, cx + hw, cz - hd, cz - hd + t, y1);
  W.top(cx - hw, cx - hw + t, cz - hd + t, cz + hd - t, y1); W.top(cx + hw - t, cx + hw, cz - hd + t, cz + hd - t, y1);
}
/** Pitched roof (ridge along the longer axis for hips, along X for gables) with eaves overhang ov. */
function pitched(W, type, hw, hd, y, rh, ov, roofKind, roofRgb, wallKind, wallRgb, det, cx = 0, cz = 0) {
  const a = hw + (type === 'hip' ? ov : 0), b = hd + ov, yr = y + rh;
  W.surf(roofKind, roofRgb);
  if (type === 'gable') {
    const ye = y - (ov * rh) / hd;
    W.quad(cx - a, ye, cz + b, cx + a, ye, cz + b, cx + a, yr, cz, cx - a, yr, cz); W.quad(cx + a, ye, cz - b, cx - a, ye, cz - b, cx - a, yr, cz, cx + a, yr, cz);
    W.surf(wallKind, wallRgb);
    W.tri(cx + hw, y, cz + hd, cx + hw, y, cz - hd, cx + hw, yr, cz); W.tri(cx - hw, y, cz - hd, cx - hw, y, cz + hd, cx - hw, yr, cz);
    if (det && ov > 0) { W.bottom(cx - hw, cx + hw, cz + hd, cz + b, ye); W.bottom(cx - hw, cx + hw, cz - b, cz - hd, ye); }
    return;
  }
  const m = Math.min(hw, hd), ye = y - (ov * rh) / m;
  if (hw >= hd) {
    const r = hw - hd;
    W.quad(cx - a, ye, cz + b, cx + a, ye, cz + b, cx + r, yr, cz, cx - r, yr, cz); W.quad(cx + a, ye, cz - b, cx - a, ye, cz - b, cx - r, yr, cz, cx + r, yr, cz);
    W.tri(cx + a, ye, cz + b, cx + a, ye, cz - b, cx + r, yr, cz); W.tri(cx - a, ye, cz - b, cx - a, ye, cz + b, cx - r, yr, cz);
  } else {
    const r = hd - hw;
    W.quad(cx + a, ye, cz + b, cx + a, ye, cz - b, cx, yr, cz - r, cx, yr, cz + r); W.quad(cx - a, ye, cz - b, cx - a, ye, cz + b, cx, yr, cz + r, cx, yr, cz - r);
    W.tri(cx - a, ye, cz + b, cx + a, ye, cz + b, cx, yr, cz + r); W.tri(cx + a, ye, cz - b, cx - a, ye, cz - b, cx, yr, cz - r);
  }
  if (det && ov > 0) { W.surf(wallKind, wallRgb); W.bottom(cx - a, cx + a, cz + hd, cz + b, ye); W.bottom(cx - a, cx + a, cz - b, cz - hd, ye); W.bottom(cx - a, cx - hw, cz - hd, cz + hd, ye); W.bottom(cx + hw, cx + a, cz - hd, cz + hd, ye); }
}
function dome(W, hw, hd, y, rgb) {
  const r = Math.min(hw, hd) * 0.8, seg = 10, rings = 4;
  W.surf('conc', rgb); W.top(-hw, hw, -hd, hd, y);
  for (let j = 0; j < rings; j++) {
    const a0 = (j / rings) * 1.5708, a1 = ((j + 1) / rings) * 1.5708, r0 = r * Math.cos(a0), r1 = r * Math.cos(a1), y0 = y + r * Math.sin(a0), y1 = y + r * Math.sin(a1);
    for (let i = 0; i < seg; i++) {
      const p0 = (i / seg) * 6.2832, p1 = ((i + 1) / seg) * 6.2832;
      W.quad(r0 * Math.sin(p0), y0, r0 * Math.cos(p0), r0 * Math.sin(p1), y0, r0 * Math.cos(p1), r1 * Math.sin(p1), y1, r1 * Math.cos(p1), r1 * Math.sin(p0), y1, r1 * Math.cos(p0));
    }
  }
}
/** Sign board on the current face: dark backing box + glowing sign quad. */
function sign(W, e, uc, yc, width, n, always) {
  if (MID) return;
  const h = width / e.aspect;
  W.fac(T.DARK, WHITE, 0); fbox(W, uc - width / 2 - 0.08, uc + width / 2 + 0.08, yc - h / 2 - 0.08, yc + h / 2 + 0.08, n - 0.22, n - 0.02, 0);
  W.fac({ layer: e.layer }, WHITE, always ? -2 : -1); fq(W, uc - width / 2, uc + width / 2, yc - h / 2, yc + h / 2, n, 0, 1, e.v0 + 0.004, e.v1 - 0.004);
}
/** Flat sign panel (2 triangles) on a painted fascia: shop boards. */
function panel(W, e, uc, yc, width, n) {
  if (MID) return;
  const h = width / e.aspect;
  W.fac({ layer: e.layer }, WHITE, -1); fq(W, uc - width / 2, uc + width / 2, yc - h / 2, yc + h / 2, n, 0, 1, e.v0 + 0.004, e.v1 - 0.004);
}
function neon(W, u0, u1, y0, y1, n, rgb) { if (MID) return; W.fac(T.WHITE, rgb, -1); fq(W, u0, u1, y0, y1, n, 0, 1, 0, 1); }
/** Roof-top sign readable from the front and the back. */
function roofSign(W, e, hw, hd, y, width) {
  if (MID) return;
  const h = width / e.aspect;
  W.fac(T.DARK, WHITE, 0); W.box(-width / 2, -width / 2 + 0.25, y, y + 1.2, -0.12, 0.12); W.box(width / 2 - 0.25, width / 2, y, y + 1.2, -0.12, 0.12);
  face(0, hw, 0); sign(W, e, 0, y + 1.2 + h / 2, width, 0.14);
  face(2, hw, 0); sign(W, e, 0, y + 1.2 + h / 2, width, 0.14);
}
function plant(W, hw, hd, y, n) {
  if (MID) return;
  for (let i = 0; i < n; i++) {
    const w = 1.6 + R() * 2.6, d = 1.4 + R() * 2, h = 1.2 + R() * 1.6, x = (R() - 0.5) * (hw * 2 - w - 2), z = (R() - 0.5) * (hd * 2 - d - 2);
    W.fac(T.MECH, LIGHTM, 0); W.box(x - w / 2, x + w / 2, y, y + h, z - d / 2, z + d / 2);
  }
}
/** Rooftop clutter of an Istanbul flat roof: water tanks on a frame, chimney stacks, satellite dishes, a solar heater. */
function roofClutter(W, hw, hd, y, rgb, kind, nTank, nChim, nDish, nSolar) {
  if (MID) return;
  const sx = Math.max(0.5, hw - 1.6), sz = Math.max(0.5, hd - 1.6);
  for (let i = 0; i < nTank; i++) {
    const x = (R() * 2 - 1) * sx, z = (R() * 2 - 1) * sz, l = 1.4 + R() * 0.8, r = 0.5 + R() * 0.2, along = R() < 0.5;
    W.fac(T.TANK, WHITE, 0);
    if (along) W.box(x - l / 2, x + l / 2, y + 0.35, y + 0.35 + r * 2, z - r, z + r); else W.box(x - r, x + r, y + 0.35, y + 0.35 + r * 2, z - l / 2, z + l / 2);
  }
  for (let i = 0; i < nChim; i++) {
    const x = (R() * 2 - 1) * (hw - 0.6), z = (R() < 0.5 ? -1 : 1) * (hd - 0.6) * (0.5 + R() * 0.5), w = 0.45 + R() * 0.5, h = 1.0 + R() * 0.9;
    W.surf(kind, shade(rgb, 0.85)); W.box(x - w / 2, x + w / 2, y, y + h, z - 0.25, z + 0.25);
  }
  for (let i = 0; i < nDish; i++) dishAt(W, (R() * 2 - 1) * sx, y + 0.9 + R() * 0.4, (R() * 2 - 1) * sz, 0.35 + R() * 0.2, R() * 0.8 - 0.4);
  if (nSolar) solar(W, hw, hd, y, nSolar);
}
/** Satellite dish: a hexagon facing roughly south (+Z) and tilted up, front + back (8 triangles). */
function dishAt(W, x, y, z, r, yaw) {
  W.fac(T.DISH, WHITE, 0);
  const c = Math.cos(yaw), s = Math.sin(yaw), tilt = 0.35;
  const pts = [];
  for (let i = 0; i < 6; i++) { const a = (i / 6) * 6.2832, lx = Math.cos(a) * r, ly = Math.sin(a) * r; const lz = -ly * tilt; pts.push([x + lx * c + lz * s, y + ly, z - lx * s + lz * c, 0.5 + Math.cos(a) * 0.5, 0.5 + Math.sin(a) * 0.5]); }
  const q = (a, b2, d, e, back) => {
    const A = pts[a], B = pts[b2], D = pts[d], E = pts[e];
    if (back) W.quad(E[0], E[1], E[2], D[0], D[1], D[2], B[0], B[1], B[2], A[0], A[1], A[2], 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5);
    else W.quad(A[0], A[1], A[2], B[0], B[1], B[2], D[0], D[1], D[2], E[0], E[1], E[2], A[3], A[4], B[3], B[4], D[3], D[4], E[3], E[4]);
  };
  q(0, 1, 2, 3, false); q(3, 4, 5, 0, false); q(0, 1, 2, 3, true); q(3, 4, 5, 0, true);
}
/** Outdoor AC unit on the current face at (u, y) with brackets implied (one box, 10 triangles). */
function acOn(W, u, y) {
  if (MID) return;
  W.fac(T.ACU, WHITE, 0); fbox(W, u - 0.4, u + 0.4, y, y + 0.55, 0, 0.3, 0);
}
/** Solar water heaters (common on Anatolian-side and outskirts roofs). */
function solar(W, hw, hd, y, n) {
  if (MID) return;
  for (let i = 0; i < n; i++) {
    const x = (R() - 0.5) * (hw * 2 - 4), z = (R() - 0.5) * (hd * 2 - 4);
    W.fac(T.SOLAR, WHITE, 0); W.quad(x - 1, y + 0.25, z + 0.9, x + 1, y + 0.25, z + 0.9, x + 1, y + 1.3, z - 0.5, x - 1, y + 1.3, z - 0.5, 0, 0, 1, 0, 1, 1, 0, 1);
    W.fac(T.TANK, WHITE, 0); W.box(x - 0.9, x + 0.9, y + 1.15, y + 1.7, z - 1.0, z - 0.5, 0);
  }
}
/** Balcony band on the current face: slab + parapet front (BAL family → railing / glazed / solid, per flat), sides,
 *  soffit and floor (10 triangles). y = floor level of the storey it serves. */
function balcony(W, u0, u1, y, dep, rgb, kind, vrow, uo) {
  if (MID) return;
  const y0 = y - 0.2, y1 = y + 1.05, nb = Math.max(1, Math.round((u1 - u0) / 3.2));
  W.fac(T.BAL, rgb, undefined, kind);
  fq(W, u0, u1, y0, y1, dep, F.s * 40 + uo, F.s * 40 + uo + nb, vrow, vrow + 1);
  const ax = F.px + F.tx * u0, az = F.pz + F.tz * u0, bx = F.px + F.tx * u1, bz = F.pz + F.tz * u1;
  W.wall(ax, az, ax + F.nx * dep, az + F.nz * dep, y0, y1, F.s * 40 + uo, F.s * 40 + uo + 0.35, vrow, vrow + 1);
  W.wall(bx + F.nx * dep, bz + F.nz * dep, bx, bz, y0, y1, F.s * 40 + uo + nb - 0.35, F.s * 40 + uo + nb, vrow, vrow + 1);
  W.surf(kind, shade(rgb, 0.9));
  fquad(W, [u0, y0, 0, u1, y0, 0, u1, y0, dep, u0, y0, dep]);
  W.surf('conc', ROOFGREY); fquad(W, [u0, y, dep, u1, y, dep, u1, y, 0, u0, y, 0]);
}
/** French balcony (4 triangles): a shallow railing front + its floor slab on the current face. */
function frenchBal(W, u0, u1, y, rgb, kind, vrow) {
  if (MID) return;
  const nb = Math.max(1, Math.round((u1 - u0) / 3.2));
  W.fac(T.BAL, rgb, undefined, kind); fq(W, u0, u1, y - 0.12, y + 1.0, 0.4, F.s * 40, F.s * 40 + nb, vrow, vrow + 1);
  W.surf('conc', ROOFGREY); fquad(W, [u0, y, 0.4, u1, y, 0.4, u1, y, 0, u0, y, 0]);
}
/** Striped awning over [u0, u1] at height ya on the current face (6 triangles). */
function awning(W, u0, u1, ya, k) {
  if (MID) return;
  const v0 = k / 4 + 0.01, v1 = v0 + 0.23, d = 1.2, n = Math.max(1, Math.round((u1 - u0) / 1.2));
  W.fac(T.AWNING, WHITE, 0);
  fquad(W, [u0, ya - 0.55, d, u1, ya - 0.55, d, u1, ya, 0.05, u0, ya, 0.05], [0, v0, n, v0, n, v1, 0, v1]);
  fquad(W, [u1, ya - 0.55, d, u0, ya - 0.55, d, u0, ya, 0.05, u1, ya, 0.05], [0, v0, n, v0, n, v1, 0, v1]);
  fq(W, u0, u1, ya - 0.8, ya - 0.55, d, 0, n, v0, v0 + 0.08);
}
/** Side walls blind where a neighbour abuts (party wall) — bit s of ctx.adj. */
const adj = (s) => (CTX.adj >> s) & 1;
/** Shop names for the ground floor: a sign different from the previous one. */
let lastSign = -1;
function shopSign() { let i = (R() * SIGNS.shop.length) | 0; if (i === lastSign) i = (i + 1 + ((R() * 5) | 0)) % SIGNS.shop.length; lastSign = i; return SIGNS.shop[i]; }

// ---------------------------------------------------------------- towers (Levent / Maslak / Ataşehir)
function genTower(W, b, det) {
  seedR(b.seed);
  const hw = b.w / 2, hd = b.d / 2, H = b.height, variant = (R() * 4) | 0, glass = palPick(PAL.glass), cw = [T.CW_A, T.CW_B, T.CW_C][(R() * 3) | 0];
  const crown = (R() * 5) | 0, sg = R(), neonC = pick(PAL.led), signI = (R() * 4) | 0;
  const pod = R() < 0.7, podH = pod ? 9 + ((R() * 2) | 0) * 4 : 0, k0 = pod ? 0.72 + R() * 0.1 : 1;
  const tiers = variant === 1 ? [[1, 0.66], [0.82, 1]] : variant === 2 ? [[1, 0.5], [0.86, 0.8], [0.7, 1]] : variant === 3 ? [[1, 0.88], [0.92, 1]] : [[1, 1]];
  // podium: retail glass + lobby under a canopy, sign band
  if (pod) {
    for (let s = 0; s < 4; s++) {
      face(s, hw, hd);
      W.fac(s === 0 ? T.CW_G : T.OFF_G, s === 0 ? WHITE : C('#c9c4b8'), undefined, 'conc'); fq(W, -F.hl, F.hl, 0, podH, 0, s * 40, s * 40 + bays(F.hl * 2, 6), 0, 1);
    }
    flatTop(W, 0, 0, hw, hd, podH, 1.1, ROOFGREY, 'conc', LIGHTM, det);
    if (det) { face(0, hw, hd); W.surf('conc', LIGHTM); fbox(W, -hw * 0.45, hw * 0.45, 4.6, 5.0, 0, 2.6, 0); neon(W, -hw * 0.45, hw * 0.45, 4.62, 4.9, 2.62, neonC); }
  }
  let y0 = podH, v0 = 0, thw = hw * k0, thd = hd * k0;
  for (let i = 0; i < tiers.length; i++) {
    const y1 = H * tiers[i][1]; thw = hw * k0 * tiers[i][0]; thd = hd * k0 * tiers[i][0];
    const lob = i === 0 && !pod && det ? 7.4 : 0, ys = Math.max(y0, lob), crownTier = variant === 3 && i === 1;
    const nv = Math.max(1, Math.round((y1 - ys) / 3.7));
    if (crownTier) ring(W, 0, 0, thw, thd, ys, y1, T.MECH, Math.max(1, Math.round((y1 - ys) / 3)), 0, LIGHTM, 0);
    else ring(W, 0, 0, thw, thd, ys, y1, cw, nv, v0, glass, 0.42, 'conc');
    v0 += nv;
    if (i < tiers.length - 1 || crown !== 1) { W.surf('conc', ROOFGREY); W.top(-thw, thw, -thd, thd, y1); }
    if (det) {
      W.fac(T.MECH, cw === T.CW_B ? LIGHTM : C('#9aa0a4'), 0);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) W.box(sx * thw - 0.45, sx * thw + 0.45, ys, y1 + 0.9, sz * thd - 0.45, sz * thd + 0.45);
    }
    y0 = y1;
  }
  if (!pod && det) for (let s = 0; s < 4; s++) {
    face(s, hw, hd); const nb = bays(F.hl * 2, 6);
    W.fac(T.CW_G, WHITE, 1); fq(W, -F.hl, F.hl, 0, 7.4, 0, s * 40, s * 40 + nb, 0, 1);
    W.surf('conc', LIGHTM); fbox(W, -F.hl - 1.2, F.hl + 1.2, 7.4 - 0.45, 7.4, -0.2, 1.3, 0);
    if (s === 0) neon(W, -F.hl * 0.5, F.hl * 0.5, 7.4 - 0.38, 7.4 - 0.12, 1.34, neonC);
  }
  seedR(b.seed ^ 0x51ed27);
  const top = H;
  if (crown === 0) { // spire: four-sided pyramid cap + mast
    const ph = Math.min(thw, thd) * 1.2;
    W.fac(cw, glass, 0.3, 'conc');
    for (let s = 0; s < 4; s++) { face(s, thw, thd); fquad(W, [-F.hl, top, 0, F.hl, top, 0, 0.3, top + ph, -F.hl + 0.3, -0.3, top + ph, -F.hl + 0.3], [s * 40, v0, s * 40 + 4, v0, s * 40 + 2.2, v0 + 3, s * 40 + 1.8, v0 + 3]); }
    W.fac(T.DARK, WHITE, 0); W.box(-0.25, 0.25, top + ph - 0.5, top + ph + 14, -0.25, 0.25, 2);
    W.fac(T.WHITE, RED, -2); W.box(-0.45, 0.45, top + ph + 14, top + ph + 14.8, -0.45, 0.45, 0);
  } else if (crown === 1) { // slanted top: the roof plane rises to the back, glass gables
    const rise = Math.min(14, thd * 0.9);
    W.fac(cw, glass, 0.3, 'conc');
    face(1, thw, thd); fquad(W, [-thd, top, 0, thd, top, 0, thd, top + rise, 0, thd, top + rise, 0], [40, v0, 44, v0, 44, v0 + 3, 44, v0 + 3]);
    face(3, thw, thd); fquad(W, [-thd, top, 0, thd, top, 0, -thd, top + rise, 0, -thd, top + rise, 0], [120, v0, 124, v0, 120, v0 + 3, 120, v0 + 3]);
    face(2, thw, thd); fq(W, -thw, thw, top, top + rise, 0, 80, 80 + bays(thw * 2, 3), v0, v0 + Math.max(1, Math.round(rise / 3.7)));
    W.surf('conc', ROOFGREY); W.quad(-thw, top, thd, thw, top, thd, thw, top + rise, -thd, -thw, top + rise, -thd);
    if (det) for (const sx of [-1, 1]) { face(sx > 0 ? 1 : 3, thw, thd); neon(W, -thd, thd, top - 0.1, top + 0.15, 0.05, neonC); }
  } else if (crown === 2) { // open fin crown, lit edges at night
    const fh = 8 + R() * 6;
    W.fac(T.MECH, LIGHTM, 0); W.box(-thw * 0.45, thw * 0.45, top, top + 4.2, -thd * 0.45, thd * 0.45);
    W.fac(cw, glass, 0.15, 'conc');
    for (let s = 0; s < 4; s++) { face(s, thw, thd); fq(W, -F.hl, F.hl, top, top + fh, 0.05, s * 40, s * 40 + bays(F.hl * 2, 3), v0, v0 + 2); if (det) fq(W, F.hl, -F.hl, top, top + fh, -0.2, s * 40, s * 40 + bays(F.hl * 2, 3), v0, v0 + 2); }
    if (det) for (let s = 0; s < 4; s++) { face(s, thw, thd); neon(W, -F.hl, F.hl, top + fh - 0.4, top + fh, 0.08, neonC); }
  } else if (crown === 3) { // helipad
    W.fac(T.MECH, LIGHTM, 0); W.box(-thw * 0.4, thw * 0.4, top, top + 3, -thd * 0.4, thd * 0.4);
    const r = Math.min(thw, thd) * 0.85, y = top + 3.2;
    W.surf('conc', C('#5a5f63'));
    for (let i = 0; i < 8; i++) { const a0 = (i / 8) * 6.2832, a1 = ((i + 1) / 8) * 6.2832; W.tri(0, y, 0, Math.sin(a0) * r, y, Math.cos(a0) * r, Math.sin(a1) * r, y, Math.cos(a1) * r); }
    if (det && !MID) { W.fac(T.WHITE, C('#f2f2f2'), 0); W.top(-2.2, -1.6, -2.5, 2.5, y + 0.04); W.top(1.6, 2.2, -2.5, 2.5, y + 0.04); W.top(-1.6, 1.6, -0.3, 0.3, y + 0.04); }
    if (det) for (let s = 0; s < 4; s++) { face(s, thw, thd); neon(W, -F.hl, F.hl, top + 0.15, top + 0.6, 0.12, neonC); }
  } else { // plant box + mast + optional roof sign
    W.fac(T.MECH, LIGHTM, 0); W.box(-thw * 0.45, thw * 0.45, top, top + 4.2, -thd * 0.45, thd * 0.45);
    for (let s = 0; s < 4 && det; s++) { face(s, thw, thd); W.fac(T.MECH, LIGHTM, 0); fbox(W, -F.hl, F.hl, top - 0.1, top + 0.9, -0.3, 0.12); }
    const ah = 9 + R() * 16;
    W.fac(T.DARK, WHITE, 0); W.box(-0.28, 0.28, top + 4.2, top + 4.2 + ah, -0.28, 0.28, 2);
    W.fac(T.WHITE, RED, -2); W.box(-0.5, 0.5, top + 4.2 + ah, top + 5 + ah, -0.5, 0.5, 0);
    if (det && sg < 0.5) roofSign(W, SIGNS.roof[signI], thw, thd, top + 4.2, Math.min(thw * 1.5, 16));
  }
}

// ---------------------------------------------------------------- offices
function genOffice(W, b, det) {
  seedR(b.seed);
  const hw = b.w / 2, hd = b.d / 2, H = b.height, fl = Math.max(1, b.floors), fh = H / fl, rgb = jitter(palPick(PAL.office));
  const up = [T.OFF_BAND, T.OFF_GRID, T.CW_C, T.OFF_BAND][(R() * 4) | 0], kind = ['plaster', 'conc', 'block'][(R() * 3) | 0], core = R() < 0.45, sg = R(), signI = (R() * 4) | 0, neonC = pick(PAL.led);
  const tint = up === T.CW_C ? palPick(PAL.glass) : rgb;
  if (!det) { ring(W, 0, 0, hw, hd, 0, H, up, fl, 0, tint, 0.4, kind); flatTop(W, 0, 0, hw, hd, H, 0, ROOFGREY); return; }
  for (let s = 0; s < 4; s++) { face(s, hw, hd); W.fac(adj(s) ? T.FIRE : T.OFF_G, rgb, undefined, kind); fq(W, -F.hl, F.hl, 0, fh, 0, s * 40, s * 40 + bays(F.hl * 2, 3.6), 0, 1); }
  for (let s = 0; s < 4; s++) { face(s, hw, hd); const t = adj(s) ? T.FIRE : up; W.fac(t, adj(s) ? rgb : tint, 0.4, kind); fq(W, -F.hl, F.hl, fh, H, 0, s * 40, s * 40 + bays(F.hl * 2, t.bw), 1, fl); }
  flatTop(W, 0, 0, hw, hd, H, 1, ROOFGREY, kind, rgb, true);
  seedR(b.seed ^ 0x51ed27);
  face(0, hw, hd);
  W.fac(T.DARK, LIGHTM, 0); fbox(W, -3.2, 3.2, fh - 0.5, fh - 0.2, 0, 2.4, 0); neon(W, -3.2, 3.2, fh - 0.45, fh - 0.25, 2.42, neonC);
  if (core) { const u = (R() < 0.5 ? -1 : 1) * hw * 0.55; W.surf(kind, shade(rgb, 0.82)); fbox(W, u - 2.6, u + 2.6, 0, H + 2.8, -1, 0.9); }
  plant(W, hw, hd, H, 1 + ((R() * 2) | 0));
  roofClutter(W, hw, hd, H, rgb, kind, 1, 0, 2, 0);
  if (sg < 0.16 && fl >= 6) roofSign(W, SIGNS.roof[signI], hw, hd, H, Math.min(hw * 1.3, 12));
}

// ---------------------------------------------------------------- Istanbul apartments
/** Column pattern for nb bays: W window, L living, D balcony door, S small, stair (odd centre only).
 *  rhythm (CTX.v): 0 symmetric mix (classic) · 1 pairs (W W S …) · 2 wide living windows · 3 doors + living · 4 irregular. */
function aptPattern(nb, stairFront, rhythm = 0) {
  if (rhythm === 4) { const k = [T.APT_W, T.APT_L, T.APT_D, T.APT_W, T.APT_S], o = []; for (let i = 0; i < nb; i++) o.push(stairFront && i === (nb >> 1) && (nb & 1) ? T.STAIR : k[(R() * k.length) | 0]); return o; }
  const half = [], kinds = [T.APT_W, T.APT_L, T.APT_D];
  const a = (R() * 3) | 0, c = (R() * 3) | 0;
  for (let i = 0; i < (nb >> 1); i++) {
    if (rhythm === 1) half.push(i % 3 === 2 ? T.APT_S : T.APT_W);
    else if (rhythm === 2) half.push(i === 0 && nb > 3 ? T.APT_W : T.APT_L);
    else if (rhythm === 3) half.push(i & 1 ? T.APT_L : T.APT_D);
    else half.push(i === 0 ? kinds[a] : i === 1 ? kinds[c] : kinds[(a + i) % 3]);
  }
  const mid = nb & 1 ? [stairFront ? T.STAIR : T.APT_W] : [];
  return half.concat(mid, half.slice().reverse());
}
/** Ground-floor column tiles for a ground-floor variant (CTX.v.gf). */
function groundCols(nb, mid, gf) {
  const cols = [];
  for (let i = 0; i < nb; i++) {
    let t = T.APT_R;
    if (i === mid) t = gf === 'hall' ? T.HOTEL_G : T.APT_E;
    else if (gf === 'shops' || gf === 'cafe') t = T.SHOP;
    else if (gf === 'mixed') t = i < mid ? T.SHOP : T.APT_R;
    else if (gf === 'glass') t = T.OFF_G;
    else if (gf === 'garage') t = i === 0 || (i === nb - 1 && nb > 4) ? T.ROLL : T.APT_R;
    else if (gf === 'hall') t = Math.abs(i - mid) === 1 ? T.OFF_G : T.SHOP;
    cols.push(t);
  }
  return cols;
}
const NOV = { age: 0.5, mass: 'rect', roof: '', par: 0, gf: '', rhythm: 0, bay: 0, bal: -1, clad: '', setback: -1 };
function genApartment(W, b, det) {
  seedR(b.seed);
  if ((b.district === 'sanayi' && b.floors <= 4 && R() < 0.75) || (b.floors <= 2 && R() < 0.5)) { genGecekondu(W, b, det); return; }
  seedR(b.seed ^ 0x2c1b3c6d);
  const V = CTX.v || NOV, hasV = !!CTX.v;
  const hw = b.w / 2, hd = b.d / 2, H = b.height, fl = Math.max(2, b.floors);
  const gh = Math.min(4.4, (H / fl) * 1.25), fh = (H - gh) / (fl - 1), rgb = jitter(palPick(PAL.apt));
  let kind = R() < 0.85 ? 'plaster' : 'conc';
  if (V.clad === 'conc' || V.clad === 'brick' || V.clad === 'old' || V.clad === 'block') kind = V.clad;
  const shopP = b.district === 'merkez' || b.district === 'eski_carsi' ? 0.7 : 0.3, shops0 = !b.poi && R() < shopP;
  const gf = b.poi ? 'resi' : V.gf || (shops0 ? 'shops' : 'resi'), shops = gf === 'shops' || gf === 'cafe' || gf === 'mixed' || gf === 'hall';
  const lay = CTX.lay >= 0 ? CTX.lay % 4 : (R() * 4) | 0;               // 0 full overhang · 1 centre çıkma · 2 corner cumba · 3 flat + balconies
  const rec = lay === 0 ? 0.9 + R() * 0.4 : 0, bayW = 3.3 + R() * 0.3, nbF = bays(b.w, V.bay || bayW), stairFront = (nbF & 1) === 1 && R() < 0.7;
  const pent0 = b.roof !== 'hip' && fl >= 5 && R() < 0.35, roofRgb = palPick(PAL.roof), lit = b.poi === 'safehouse' ? 0.7 : 0.5, flat = pick(PAL.flat);
  const roofT = V.roof || (b.roof === 'hip' ? 'hip' : 'flat');
  const pent = hasV ? V.setback > 0 && (roofT === 'flat' || roofT === 'ext') && fl >= 4 : pent0;
  const nSet = pent ? (hasV ? Math.min(V.setback, fl - 3) : 1) : 0;
  const base = R() < 0.5 ? shade(rgb, 0.86) : jitter(PAL.apt[(CTX.pal + 5 + 16) % PAL.apt.length]);   // two-tone plinth on some
  const baseKind = V.clad === 'stone' ? 'stone' : kind;
  const flU = fl - nSet, Hu = gh + (flU - 1) * fh;                                  // top of the main block
  const sideFree = !adj(1) ? 1 : !adj(3) ? 3 : 0, cornerSide = lay === 2 && sideFree ? sideFree : 0;
  const glassF = V.clad === 'glass', glassRgb = glassF ? palPick(PAL.glass) : null;
  if (!det) {
    const tiles = [glassF ? T.CW_A : T.APT_W, adj(1) ? T.FIRE : T.APT_S, T.APT_D, adj(3) ? T.FIRE : T.APT_S];
    if (!hasV) {
      ring(W, 0, 0, hw, hd, 0, H, tiles, fl, 0, rgb, lit, kind);
      if (b.roof === 'hip') pitched(W, 'hip', hw, hd, H, Math.min(hw, hd) * 0.38, 0, 'roof', roofRgb, kind, rgb, false); else flatTop(W, 0, 0, hw, hd, H, 0, ROOFGREY);
      return;
    }
    ring(W, 0, 0, hw, hd, 0, H, tiles, fl, 0, rgb, lit, kind);                     // setbacks read as one block from afar
    aptRoof(W, roofT, hw, hd, H, 0, fh, roofRgb, kind, rgb, flat, lit, false);
    return;
  }
  // ---- ground floor (shops / entrance / raised flats / café / glass storefront / garage / hall), recessed on lay 0
  face(0, hw, hd);
  {
    const mid = nbF >> 1, cols = groundCols(nbF, mid, gf);
    columns(W, cols, -hw, hw, 0, gh, 0, 1, -rec, base, baseKind);
    if (rec > 0) {
      W.surf(kind, shade(rgb, 0.8)); W.bottom(-hw, hw, hd - rec, hd, gh);
      W.surf(baseKind, base); face(1, hw, hd); fq(W, -hd, -hd + rec, 0, gh, 0); face(3, hw, hd); fq(W, hd - rec, hd, 0, gh, 0);
      face(0, hw, hd);
      W.surf('conc', shade(base, 0.9)); for (const u of [-hw + 0.35, hw - 0.35]) fbox(W, u - 0.25, u + 0.25, 0, gh, -rec + 0.1, -0.15);
    }
    // shop boards on the fascia zone, awnings on some, entrance canopy; café tables on the pavement
    if (shops && !MID) {
      const bw = (2 * hw) / nbF;
      for (let i = 0; i < nbF; i++) {
        if (cols[i] !== T.SHOP) continue;
        const uc = -hw + (i + 0.5) * bw;
        panel(W, shopSign(), uc, gh * 0.865, Math.min(bw * 0.86, 3.0), -rec + 0.05);
        if (R() < (gf === 'cafe' ? 1 : 0.4)) awning(W, uc - bw * 0.42, uc + bw * 0.42, gh * 0.74, (R() * 4) | 0);
      }
      if (gf === 'cafe') cafeTables(W, -hw + 0.6, -hw + mid * bw - 0.4, 0.3);
    }
    const uc = -hw + (mid + 0.5) * ((2 * hw) / nbF);
    W.surf('conc', LIGHTM); fbox(W, uc - 1.2, uc + 1.2, gh * 0.8, gh * 0.8 + 0.18, -rec, -rec + 1.0, 0);
  }
  for (const s of [1, 2, 3]) {
    face(s, hw, hd);
    const u0 = s === 1 ? -hd + rec : -F.hl, u1 = s === 3 ? hd - rec : F.hl;
    W.fac(adj(s) ? T.FIRE : T.APT_R, base, undefined, baseKind); fq(W, u0, u1, 0, gh, 0, s * 40, s * 40 + bays(u1 - u0, 3.4), 0, 1);
  }
  // string course between the plinth and the upper floors
  if (!MID) { W.surf(kind, shade(rgb, 1.08)); face(0, hw, hd); fbox(W, -hw, hw, gh - 0.05, gh + 0.18, 0, 0.12, 0); }
  // ---- upper floors
  const nU = flU - 1, yU = gh;
  const front = aptPattern(nbF, stairFront, V.rhythm);
  let pu0 = 0, pu1 = 0, pd = 0;                                                     // projection on the front (u range, depth)
  if (lay === 1) { const w = Math.max(1, Math.round(nbF * 0.4)); const m0 = (nbF - w) >> 1; pu0 = -hw + (m0 * 2 * hw) / nbF; pu1 = pu0 + (w * 2 * hw) / nbF; pd = 0.8; }
  if (cornerSide) { const w = Math.min(2, nbF - 1); if (cornerSide === 1) { pu1 = hw; pu0 = hw - (w * 2 * hw) / nbF; } else { pu0 = -hw; pu1 = -hw + (w * 2 * hw) / nbF; } pd = 0.75; }
  face(0, hw, hd);
  if (glassF) { W.fac(T.CW_A, glassRgb, 0.45, 'conc'); fq(W, -hw, hw, yU, Hu, 0, 0, bays(b.w, 3), 1, 1 + nU); }
  else columns(W, front, -hw, hw, yU, Hu, 1, nU, 0, rgb, kind, 0, lit);
  if (pd > 0) { // projecting bay (çıkma / corner cumba): front + sides + soffit + cap
    const bw = (2 * hw) / nbF, i0 = Math.round((pu0 + hw) / bw), i1 = Math.round((pu1 + hw) / bw);
    const cols = []; for (let i = i0; i < i1; i++) cols.push(front[i] === T.STAIR ? T.STAIR : T.APT_W);
    columns(W, cols, pu0, pu1, yU + 0.3, Hu, 1, nU, pd, rgb, kind, 20 + i0, lit);
    W.fac(T.APT_S, rgb, lit, kind);
    const ax = F.px + F.tx * pu0, az = F.pz + F.tz * pu0, bx = F.px + F.tx * pu1, bz = F.pz + F.tz * pu1;
    W.wall(ax, az, ax + F.nx * pd, az + F.nz * pd, yU + 0.3, Hu, 60, 60.3, 1, 1 + nU);
    W.wall(bx + F.nx * pd, bz + F.nz * pd, bx, bz, yU + 0.3, Hu, 61, 61.3, 1, 1 + nU);
    W.surf(kind, shade(rgb, 0.82)); fquad(W, [pu0, yU + 0.3, 0, pu1, yU + 0.3, 0, pu1, yU + 0.3, pd, pu0, yU + 0.3, pd]);
    W.surf(kind, shade(rgb, 1.04)); fquad(W, [pu0, Hu + 0.15, pd + 0.1, pu1, Hu + 0.15, pd + 0.1, pu1, Hu + 0.15, 0, pu0, Hu + 0.15, 0]);
    fq(W, pu0, pu1, Hu, Hu + 0.15, pd + 0.1);
  }
  for (const s of [1, 2, 3]) {
    face(s, hw, hd);
    if (adj(s)) { W.fac(T.FIRE, rgb, 0, kind); fq(W, -F.hl, F.hl, yU, Hu, 0, s * 40, s * 40 + bays(F.hl * 2, 4), 1, 1 + nU); continue; }
    const nb = bays(F.hl * 2, 3.4);
    const cols = [];
    for (let i = 0; i < nb; i++) cols.push(s === 2 ? (nb > 2 && i === (nb >> 1) && !stairFront ? T.STAIR : (i & 1) ? T.APT_S : T.APT_D) : (i === (nb >> 1) && nb > 2) ? T.APT_S : T.APT_W);
    columns(W, cols, -F.hl, F.hl, yU, Hu, 1, nU, 0, rgb, kind, 0, lit);
  }
  // cladding bands (1960s–70s mosaic tiles / ceramic panels) between the window rows
  if ((V.clad === 'mosaic' || V.clad === 'ceramic') && !MID) {
    const t = V.clad === 'mosaic' ? T.MOSAIC : T.CERAMIC, crgb = V.clad === 'mosaic' ? WHITE : lighten(rgb);
    for (const s of [0, 1, 3]) {
      if (s && adj(s)) continue;
      face(s, hw, hd); W.surf(t, crgb);
      for (let f = 1; f <= nU; f++) { const y = yU + (f - 1) * fh; fq(W, -F.hl, F.hl, f === 1 ? y : y - 0.2 * fh, y + 0.25 * fh, 0.03); }
    }
  }
  // ---- balconies (front spans outside the projection, back spans), AC units
  if (!MID) {
    const bw = (2 * hw) / nbF, spans = [];
    const bt = glassF ? 0 : V.bal;
    if (bt === 1) { if (pd > 0) { if (pu0 + hw > 2) spans.push([-hw + 0.3, pu0 - 0.2]); if (hw - pu1 > 2) spans.push([pu1 + 0.2, hw - 0.3]); } else spans.push([-hw + 0.3, hw - 0.3]); }
    else if (bt === 2) { for (let i = 0; i < nbF; i++) { const u0 = -hw + i * bw + 0.35, u1 = -hw + (i + 1) * bw - 0.35; if ((i & 1) === 0 && i !== (nbF >> 1) && !(pd > 0 && u1 > pu0 && u0 < pu1)) spans.push([u0, u1, 0.75]); } }
    else if (bt === 3) { if (!(pd > 0 && pu0 < -hw + bw * 1.5)) spans.push([-hw + 0.05, -hw + bw * 1.2, 1.15, 3]); if (!(pd > 0 && pu1 > hw - bw * 1.5)) spans.push([hw - bw * 1.2, hw - 0.05, 1.15, 1]); }
    else if (bt === 0) { /* flat facade */ }
    else if (lay === 1) { spans.push([-hw + 0.3, pu0 - 0.2], [pu1 + 0.2, hw - 0.3]); }
    else if (cornerSide) { if (cornerSide === 1) spans.push([-hw + bw * 0.5, pu0 - 0.3]); else spans.push([pu1 + 0.3, hw - bw * 0.5]); }
    else if (lay === 3) { const g = nbF >= 5 ? 2 : 1; if (g === 2) spans.push([-hw + 0.3, -bw * 0.6], [bw * 0.6, hw - 0.3]); else spans.push([-hw + bw * 0.5, hw - bw * 0.5]); }
    else if (R() < 0.6) spans.push([-hw + 0.4, -hw + bw * 2 - 0.2], [hw - bw * 2 + 0.2, hw - 0.4]);
    face(0, hw, hd);
    for (const [u0, u1, dep] of spans) if (u1 - u0 > (dep ? 1.2 : 1.8)) for (let f = 1; f <= nU; f++) {
      if (bt === 2) frenchBal(W, u0, u1, yU + (f - 1) * fh, shade(rgb, 0.96), kind, f); else balcony(W, u0, u1, yU + (f - 1) * fh, dep || 1.15, shade(rgb, 0.96), kind, f, 0);
    }
    for (const [, , , wrap] of spans) if (wrap && !adj(wrap)) { // corner balconies wrap round onto the free side
      face(wrap, hw, hd); const a = wrap === 1 ? -hd + 0.05 : hd - Math.min(bw, hd), c = wrap === 1 ? -hd + Math.min(bw, hd) : hd - 0.05;
      for (let f = 1; f <= nU; f++) balcony(W, a, c, yU + (f - 1) * fh, 1.0, shade(rgb, 0.96), kind, f + 40, 0);
    }
    if (!adj(2)) { face(2, hw, hd); const w = Math.min(hw * 0.9, 6); for (let f = 1; f <= nU; f++) balcony(W, -w, w, yU + (f - 1) * fh, 1.1, shade(rgb, 0.96), kind, f + 20, 0); }
    const nAc = 2 + ((R() * 3) | 0);
    for (let i = 0; i < nAc; i++) {
      const s = [1, 3, 1, 3][(R() * 4) | 0];
      if (adj(s)) continue;
      face(s, hw, hd); const u = (R() * 2 - 1) * (F.hl - 1.5), f = 1 + ((R() * nU) | 0);
      acOn(W, u, yU + (f - 1) * fh + 0.25);
    }
  }
  // ---- roof
  seedR(b.seed ^ 0x51ed27);
  if (!hasV && b.roof === 'hip') {
    pitched(W, 'hip', hw, hd, Hu, Math.min(hw, hd) * 0.36, 0.45, 'roof', roofRgb, kind, rgb, true);
    hipExtras(W, hw, hd, Hu, rgb, kind);
  } else if (pent) { // setback storeys (çatı katı / stepped terraces) set back from the front, terraces with railings and pergolas
    for (let i = 1; i <= nSet; i++) {
      const back = 2.8 * i, phd = hd - back / 2, pcz = -back / 2, y0 = Hu + (i - 1) * fh, y1 = Hu + i * fh;
      for (let s = 0; s < 4; s++) { face(s, hw, phd, 0, pcz); const t = s === 0 ? T.APT_D : adj(s) ? T.FIRE : T.APT_S; W.fac(t, rgb, lit, kind); fq(W, -F.hl, F.hl, y0, y1, 0, s * 40 + 7, s * 40 + 7 + bays(F.hl * 2, 3.4), fl + i - 1, fl + i); }
      W.surf('conc', flat); W.top(-hw, hw, hd - back, hd - back + 2.8, y0);
      if (!MID) { face(0, hw, hd - back + 2.8); W.fac(T.BAL, rgb, 0.4, kind); fq(W, -hw, hw, y0, y0 + 1.05, 0, 9, 9 + bays(b.w, 3.2), fl + 3, fl + 4); W.fac(T.DARK, WHITE, 0); fbox(W, -hw + 0.6, -hw + 4.2, y0 + 2.5, y0 + 2.62, -2.7, -0.2, 0); }
    }
    const back = 2.8 * nSet, phd = hd - back / 2, pcz = -back / 2, Ht = Hu + nSet * fh;
    if (roofT === 'ext' && !MID) roofExt(W, hw * 0.8, phd, Ht, rgb, kind, pcz);
    flatTop(W, 0, pcz, hw, phd, Ht, hasV ? V.par || 0.8 : 0.8, flat, kind, rgb, true);
    roofClutter(W, hw, phd, Ht, rgb, kind, 1 + ((R() * 2) | 0), 2, 1 + ((R() * 2) | 0), 0);
  } else if (roofT === 'flat' || roofT === 'ext') {
    flatTop(W, 0, 0, hw, hd, Hu, hasV ? V.par || 0.9 : 0.9, flat, kind, rgb, true);
    // stair house over the core
    const sx = stairFront ? 0 : (R() - 0.5) * hw * 0.5, sz = stairFront ? hd - 3.2 : -hd + 2.4;
    W.surf(kind, shade(rgb, 0.95)); W.box(sx - 1.6, sx + 1.6, Hu, Hu + 2.6, sz - 1.8, sz + 1.8);
    if (roofT === 'ext' && !MID) roofExt(W, hw, hd, Hu, rgb, kind, 0);
    roofClutter(W, hw, hd, Hu, rgb, kind, 1 + ((R() * 3) | 0), 2 + ((R() * 3) | 0), 1 + ((R() * 3) | 0), b.district === 'sanayi' || R() < 0.15 ? 1 : 0);
  } else {
    aptRoof(W, roofT, hw, hd, Hu, 0, fh, roofRgb, kind, rgb, flat, lit, true);
    if (roofT === 'hip') hipExtras(W, hw, hd, Hu, rgb, kind);
  }
}
function hipExtras(W, hw, hd, Hu, rgb, kind) {
  if (MID) return;
  for (let i = 0; i < 2 + ((R() * 2) | 0); i++) { const x = (R() * 2 - 1) * hw * 0.6, z = (R() * 2 - 1) * hd * 0.3, w = 0.5 + R() * 0.4; W.surf(kind, shade(rgb, 0.85)); W.box(x - w / 2, x + w / 2, Hu, Hu + Math.min(hw, hd) * 0.36 + 1.1, z - 0.25, z + 0.25); }
  for (let i = 0; i < 1 + ((R() * 3) | 0); i++) dishAt(W, (R() * 2 - 1) * hw * 0.7, Hu + 1.2 + R(), hd * (0.2 + R() * 0.3), 0.4, R() - 0.5);
}
/** Roof of an apartment variant (far shells + pitched / mansard near roofs). */
function aptRoof(W, roofT, hw, hd, Hu, nSet, fh, roofRgb, kind, rgb, flat, lit, det) {
  const back = 2.8 * nSet, phd = hd - back / 2, pcz = -back / 2, Ht = Hu + nSet * fh;
  if (roofT === 'hip') pitched(W, 'hip', hw, hd, Hu, Math.min(hw, hd) * 0.36, det ? 0.45 : 0, 'roof', roofRgb, kind, rgb, det);
  else if (roofT === 'gable') pitched(W, 'gable', hw, hd, Hu, Math.min(hd, 7) * 0.55, det ? 0.5 : 0, 'roof', roofRgb, kind, rgb, det);
  else if (roofT === 'mansard') mansard(W, hw, hd, Hu, Math.min(3.2, fh * 1.05), 1.3, roofRgb, rgb, kind, lit, det);
  else flatTop(W, 0, pcz, hw, phd, Ht, 0, ROOFGREY);
}
/** Mansard storey: steep zinc / slate slopes on all four sides, flat top, dormer windows (det) on the front and back. */
function mansard(W, hw, hd, y, h, ins, roofRgb, rgb, kind, lit, det, zinc) {
  const y1 = y + h, a = hw - ins, c = hd - ins, zc = zinc === undefined ? (CTX.v ? CTX.v.age < 0.5 : false) : zinc;
  if (zc) W.surf('metal', C('#7c8287')); else W.surf('roof', shade(roofRgb, 0.8));
  W.quad(-hw, y, hd, hw, y, hd, a, y1, c, -a, y1, c); W.quad(hw, y, -hd, -hw, y, -hd, -a, y1, -c, a, y1, -c);
  W.quad(hw, y, hd, hw, y, -hd, a, y1, -c, a, y1, c); W.quad(-hw, y, -hd, -hw, y, hd, -a, y1, c, -a, y1, -c);
  W.surf('conc', ROOFGREY); W.top(-a, a, -c, c, y1);
  if (!det || MID) return;
  for (const s of [0, 2]) {
    face(s, hw, hd); const n = Math.max(1, Math.round(hw * 2 / 4.2)), step = (hw * 2) / n, dy = y + 0.35, dh = Math.min(1.9, h - 0.6);
    for (let i = 0; i < n; i++) {
      const u = -hw + (i + 0.5) * step;
      W.surf(kind, shade(rgb, 1.02)); fbox(W, u - 0.75, u + 0.75, dy, dy + dh + 0.2, -ins * 0.6, -0.1, 1);
      W.fac(T.APT_W, rgb, lit, kind); fq(W, u - 0.62, u + 0.62, dy, dy + dh, -0.08, s * 40 + 30 + i, s * 40 + 30.6 + i, 1, 1.9);
    }
  }
}
/** Rooftop extension (a later addition in another material: corrugated metal, unrendered block or a painted box) with a shed roof. */
function roofExt(W, hw, hd, y, rgb, kind, cz) {
  const w = hw * (0.7 + R() * 0.5), d = hd * (0.6 + R() * 0.6), x = (R() - 0.5) * (hw * 2 - w) * 0.8, z = cz + (R() - 0.5) * (hd * 2 - d) * 0.6 - hd * 0.15, h = 2.6;
  const m = (R() * 3) | 0, col = m === 0 ? pick(PAL.metal) : m === 1 ? C('#c9c4b8') : jitter(pick(PAL.apt));
  if (m === 0) W.surf('metal', col); else W.fac(m === 1 ? T.GEC_W : T.APT_W, col, 0.5, m === 1 ? null : kind);
  if (m === 0) W.box(x - w / 2, x + w / 2, y, y + h, z - d / 2, z + d / 2, 3);
  else { for (let s = 0; s < 4; s++) { face(s, w / 2, d / 2, x, z); fq(W, -F.hl, F.hl, y, y + h, 0, s * 40, s * 40 + bays(F.hl * 2, 3.2), 0, 1); } }
  W.surf('metal', shade(pick(PAL.metal), 0.9)); W.quad(x - w / 2 - 0.2, y + h, z + d / 2 + 0.3, x + w / 2 + 0.2, y + h, z + d / 2 + 0.3, x + w / 2 + 0.2, y + h + 0.6, z - d / 2 - 0.2, x - w / 2 - 0.2, y + h + 0.6, z - d / 2 - 0.2);
}
/** Café tables + chairs + parasols on the pavement in front of the current face (u0..u1, n = distance out). */
function cafeTables(W, u0, u1, n) {
  if (MID || u1 - u0 < 2) return;
  const k = Math.max(1, Math.min(4, Math.floor((u1 - u0) / 2.2))), step = (u1 - u0) / k, umb = R() < 0.6, uc = pick(PAL.neon);
  for (let i = 0; i < k; i++) {
    const u = u0 + (i + 0.5) * step, d = n + 0.9;
    W.surf('conc', C('#e9e6df')); fbox(W, u - 0.35, u + 0.35, 0.72, 0.76, d - 0.35, d + 0.35, 0);
    W.fac(T.DARK, WHITE, 0); fbox(W, u - 0.04, u + 0.04, 0, 0.72, d - 0.04, d + 0.04, 3);
    W.surf('metal', C('#8a6a4a')); fbox(W, u - 0.75, u - 0.45, 0, 0.85, d - 0.2, d + 0.2, 1); fbox(W, u + 0.45, u + 0.75, 0, 0.85, d - 0.2, d + 0.2, 1);
    if (umb) { W.fac(T.WHITE, shade(uc, 0.55), 0); fquad(W, [u - 1, 2.05, d - 1, u + 1, 2.05, d - 1, u + 1, 2.05, d + 1, u - 1, 2.05, d + 1]); fquad(W, [u - 1, 2.05, d + 1, u + 1, 2.05, d + 1, u + 1, 2.05, d - 1, u - 1, 2.05, d - 1]); }
  }
}

// ---------------------------------------------------------------- gecekondu / unfinished blocks on the outskirts
function genGecekondu(W, b, det) {
  seedR(b.seed ^ 0x6e6b);
  const hw = b.w / 2, hd = b.d / 2, fl = Math.max(1, Math.min(4, b.floors)), fh = 2.9, H = fl * fh, metal = pick(PAL.metal);
  const lean = R() < 0.55, plastered = R() < 0.35, rgb = plastered ? jitter(palPick(PAL.apt)) : WHITE;
  if (!det) { ring(W, 0, 0, hw, hd, 0, H, T.GEC_W, fl, 0, rgb, 0.5, null); flatTop(W, 0, 0, hw, hd, H, 0, ROOFGREY); return; }
  for (let s = 0; s < 4; s++) {
    face(s, hw, hd); const nb = bays(F.hl * 2, 3.2);
    if (s === 0) { const cols = []; for (let i = 0; i < nb; i++) cols.push(i === (nb >> 1) ? WOOD_GD : T.GEC_W); columns(W, cols, -hw, hw, 0, fh, 0, 1, 0, rgb, null); }
    else { W.fac(T.GEC_W, rgb, 0.5, null); fq(W, -F.hl, F.hl, 0, fh, 0, s * 40, s * 40 + nb, 0, 1); }
    if (fl > 1) { W.fac(adj(s) ? T.FIRE : T.GEC_W, rgb, 0.5, null); fq(W, -F.hl, F.hl, fh, H, 0, s * 40, s * 40 + nb, 1, fl); }
  }
  flatTop(W, 0, 0, hw, hd, H, 0.35, ROOFGREY, 'conc', C('#a8a49b'), true);
  if (!MID) {
    W.surf('conc', C('#9d9a92')); // rebar-crowned column stubs waiting for the next floor
    for (const [x, z] of [[-hw + 0.3, -hd + 0.3], [hw - 0.3, -hd + 0.3], [hw - 0.3, hd - 0.3], [-hw + 0.3, hd - 0.3]]) if (R() < 0.7) W.box(x - 0.18, x + 0.18, H, H + 0.6 + R() * 0.5, z - 0.18, z + 0.18);
    if (lean) { const z0 = -hd * (0.1 + R() * 0.4); W.surf('metal', metal); W.quad(-hw, H + 1.6, z0, hw, H + 1.6, z0, hw, H + 2.4, -hd, -hw, H + 2.4, -hd); W.fac(T.DARK, WHITE, 0); for (const x of [-hw + 0.3, hw - 0.3]) W.box(x - 0.06, x + 0.06, H, H + 1.6, z0 - 0.06, z0 + 0.06); }
    face(0, hw, hd); W.fac(T.DARK, WHITE, 0); fbox(W, -1.1, 1.1, fh * 0.82, fh * 0.82 + 0.08, 0, 0.9, 0);
    roofClutter(W, hw, hd, H, C('#a8a49b'), 'conc', 1 + ((R() * 2) | 0), 1, (R() * 2) | 0, R() < 0.3 ? 1 : 0);
  }
}

// ---------------------------------------------------------------- old town: Ottoman timber houses + Pera masonry blocks
const WOOD_ZONES = { fatih: 0.7, sultanahmet: 0.65, uskudar: 0.6, beylerbeyi: 0.8, kandilli: 0.8, sariyer: 0.7, bebek: 0.4, ortakoy: 0.4, adalar: 0.9, camlica: 0.4 };
const MAS_ZONES = { beyoglu: 0.9, kadikoy: 0.7, besiktas: 0.6, sisli: 0.8, moda: 0.7, kasimpasa: 0.6 };
function genOld(W, b, det) {
  seedR(b.seed);
  const z = CTX.zone, shop = b.style === 'shop' || !!b.poi;
  let pWood = z in WOOD_ZONES ? WOOD_ZONES[z] : z in MAS_ZONES ? 1 - MAS_ZONES[z] : 0.5;
  if (shop) pWood *= 0.35;
  if (b.floors > 3) pWood *= 0.3;
  if (R() < pWood && !(b.poi === 'gun_shop')) genWood(W, b, det, false); else genMasonry(W, b, det, shop);
}
/** Ottoman timber house / köşk / yalı. yali = waterfront mansion (central cumba to the sea side, very wide eaves). */
function genWood(W, b, det, yali) {
  seedR(b.seed ^ 0x1f2e3d);
  const hw = b.w / 2, hd = b.d / 2, H = b.height, fl = Math.max(1, b.floors), fh = H / fl, rgb = jitter(palPick(PAL.wood)), roofRgb = palPick(PAL.roof);
  const type = CTX.v && (CTX.v.roof === 'gable' || CTX.v.roof === 'hip') ? CTX.v.roof : b.roof === 'gable' ? 'gable' : 'hip', ov = yali ? 1.3 : 0.85 + R() * 0.35, step = fl > 1 ? Math.min(0.55, 1.1 / (fl - 1)) : 0, rh = Math.min(hw, hd) * (yali ? 0.42 : 0.5);
  const stone = C('#e8e1d2'), cumba = fl >= 2 && (yali || R() < 0.7), cf = yali && CTX.water >= 0 ? CTX.water : 0;
  if (!det) {
    ring(W, 0, 0, hw, hd, 0, H, fl > 1 ? T.WOOD_W : WOOD_GW, fl, 0, fl > 1 ? rgb : stone, 0.5, fl > 1 ? 'wood' : 'stone');
    pitched(W, type, hw, hd, H, rh, ov * 0.7, 'roof', roofRgb, 'wood', rgb, false);
    return;
  }
  // floors oversail the one below on the front and the back: top floor on the footprint, each lower floor `step` in
  for (let f = 0; f < fl; f++) {
    const ins = (fl - 1 - f) * step, fhd = hd - ins, fcz = 0, y0 = f * fh, y1 = (f + 1) * fh;
    for (let s = 0; s < 4; s++) {
      face(s, hw, fhd, 0, fcz);
      const blind = adj(s) && (s & 1);
      if (f === 0) {
        const nb = bays(F.hl * 2, 2.8);
        W.fac(blind ? T.FIRE : WOOD_GW, stone, 0.4, 'stone'); fq(W, -F.hl, F.hl, y0, y1, 0, s * 40, s * 40 + nb, 0, 1);
      } else { W.fac(blind ? T.CLAP : T.WOOD_W, rgb, 0.5, 'wood'); fq(W, -F.hl, F.hl, y0, y1, 0, s * 40, s * 40 + bays(F.hl * 2, 2.8), f, f + 1); }
    }
    if (f > 0 && step > 0) { W.fac(T.CLAP, shade(rgb, 0.7), 0, 'wood'); W.bottom(-hw, hw, hd - ins - step, hd - ins, y0); W.bottom(-hw, hw, -hd + ins, -hd + ins + step, y0); }
  }
  // the door: a double wooden door in the middle of the front ground floor
  face(0, hw, hd - (fl - 1) * step);
  W.fac(WOOD_GD, stone, 0.4, 'stone'); fq(W, -1.4, 1.4, 0, fh, 0.02, 7, 8, 0, 1);
  if (cumba) { // projecting bay on the upper floors (to the sea for a yalı)
    face(cf, hw, hd); const cw = Math.min(F.hl * 1.1, 4.8 + R() * 1.5), cu = yali ? 0 : (R() - 0.5) * (F.hl - cw / 2) * 0.8, cd = 0.7, y0 = fh + 0.15, y1 = H - 0.1;
    const nb = Math.max(1, Math.round(cw / 2.4));
    W.fac(T.CUMBA, rgb, 0.55, 'wood'); fq(W, cu - cw / 2, cu + cw / 2, y0, y1, cd, 30, 30 + nb, 1, fl);
    const ax = F.px + F.tx * (cu - cw / 2), az = F.pz + F.tz * (cu - cw / 2), bx = F.px + F.tx * (cu + cw / 2), bz = F.pz + F.tz * (cu + cw / 2);
    W.wall(ax, az, ax + F.nx * cd, az + F.nz * cd, y0, y1, 36, 36.3, 1, fl); W.wall(bx + F.nx * cd, bz + F.nz * cd, bx, bz, y0, y1, 37, 37.3, 1, fl);
    W.fac(T.CLAP, shade(rgb, 0.75), 0, 'wood'); fquad(W, [cu - cw / 2, y0, 0, cu + cw / 2, y0, 0, cu + cw / 2, y0 - 0.5, cd * 0.3, cu - cw / 2, y0 - 0.5, cd * 0.3]);
    W.fac(T.CLAP, shade(rgb, 0.85), 0, 'wood'); fquad(W, [cu - cw / 2, y0 - 0.5, cd * 0.3, cu + cw / 2, y0 - 0.5, cd * 0.3, cu + cw / 2, y0, cd, cu - cw / 2, y0, cd]);
  }
  // corner boards + eaves
  if (!MID) { // white corner boards on every oversailing floor
    W.fac(T.CLAP, lighten(rgb), 0, 'wood');
    for (let f = 1; f < fl; f++) { const e = hd - (fl - 1 - f) * step; for (const sx of [-1, 1]) for (const sz of [-1, 1]) W.box(sx * hw - 0.08, sx * hw + 0.08, f * fh, (f + 1) * fh, sz * e - 0.08, sz * e + 0.08, 3); }
  }
  pitched(W, type, hw, hd, H, rh, ov, 'roof', roofRgb, 'wood', shade(rgb, 0.8), true);
  seedR(b.seed ^ 0x51ed27);
  if (!MID) { const x = (R() - 0.5) * hw, zc = (R() < 0.5 ? -1 : 1) * hd * 0.3; W.surf('old', C('#d8cfc0')); W.box(x - 0.35, x + 0.35, H, H + rh * 0.7 + 1.2, zc - 0.35, zc + 0.35); if (R() < 0.6) dishAt(W, -x * 0.6, H + rh * 0.5, hd * 0.4, 0.38, 0.2); }
  if (b.poi === 'baron_villa') belvedere(W, hw, hd, H, rgb, roofRgb);
}
function belvedere(W, hw, hd, H, rgb, roofRgb) {
  const x = -hw + 2.5, z = -hd + 2.5;
  ring(W, x, z, 2.5, 2.5, H, H + 4, T.CUMBA, 1, 9, rgb, 0.8, null);
  W.surf('roof', roofRgb); const yt = H + 4;
  W.tri(x - 3, yt, z + 3, x + 3, yt, z + 3, x, yt + 2.4, z); W.tri(x + 3, yt, z + 3, x + 3, yt, z - 3, x, yt + 2.4, z);
  W.tri(x + 3, yt, z - 3, x - 3, yt, z - 3, x, yt + 2.4, z); W.tri(x - 3, yt, z - 3, x - 3, yt, z + 3, x, yt + 2.4, z);
}
/** 19th-century Pera block: rusticated ground floor with arched shops, pilasters, arched / brick windows, cornice. */
function genMasonry(W, b, det, shop) {
  seedR(b.seed ^ 0x3a7c11);
  const hw = b.w / 2, hd = b.d / 2, H = b.height, fl = Math.max(1, b.floors), fh = H / fl, brick = R() < 0.22, rgb = jitter(palPick(PAL.mas));
  const up = brick ? T.BRK_W : T.MAS_W, kind = R() < 0.6 ? 'old' : 'plaster', roofRgb = palPick(PAL.roof), lowHip = b.roof !== 'flat' ? R() < 0.85 : R() < 0.3;
  const cumba = !brick && fl >= 3 && R() < 0.45, bal = fl >= 2 && R() < 0.6, corn = 0.55, flat = palPick(PAL.flat);
  const upRgb = brick ? WHITE : rgb, upKind = brick ? null : kind;
  const mr = CTX.v && CTX.v.roof ? CTX.v.roof : lowHip ? 'hip' : 'flat';      // variety: mansard / gable / flat with a balustrade
  if (!det) {
    ring(W, 0, 0, hw, hd, 0, H, fl > 1 ? up : T.MAS_G, fl, 0, fl > 1 ? upRgb : rgb, 0.55, fl > 1 ? upKind : 'stone');
    if (mr === 'hip') pitched(W, 'hip', hw, hd, H, Math.min(hw, hd) * 0.3, 0, 'roof', roofRgb, kind, rgb, false);
    else if (mr === 'gable') pitched(W, 'gable', hw, hd, H, Math.min(hd, 6) * 0.5, 0, 'roof', roofRgb, kind, rgb, false);
    else if (mr === 'mansard') mansard(W, hw, hd, H, Math.min(3, fh), 1.2, roofRgb, rgb, kind, 0.55, false);
    else flatTop(W, 0, 0, hw, hd, H, 0, ROOFGREY);
    return;
  }
  const nbF = bays(b.w, 3.6);
  for (let s = 0; s < 4; s++) {
    face(s, hw, hd);
    const blind = adj(s), nb = s === 0 ? nbF : bays(F.hl * 2, 3.6);
    W.fac(blind ? T.FIRE : T.MAS_G, rgb, undefined, 'stone'); fq(W, -F.hl, F.hl, 0, fh, 0, s * 40, s * 40 + nb, 0, 1);
    if (fl > 1) { W.fac(blind ? T.FIRE : up, blind ? rgb : upRgb, 0.55, blind ? kind : upKind); fq(W, -F.hl, F.hl, fh, H, 0, s * 40, s * 40 + nb, 1, fl); }
  }
  // string course + cornice (front and free sides)
  for (let s = 0; s < 4; s++) {
    if (adj(s)) continue;
    face(s, hw, hd);
    W.surf(kind, shade(rgb, 1.06)); if (!MID) fbox(W, -F.hl, F.hl, fh - 0.12, fh + 0.12, 0, 0.18, 0);
    W.fac(T.CORNICE, rgb, 0, kind); fq(W, -F.hl - corn, F.hl + corn, H - 0.2, H + 0.75, corn, 0, bays(F.hl * 2, 2), 0, 1);
    W.surf(kind, shade(rgb, 0.7)); fquad(W, [-F.hl, H - 0.2, 0, F.hl, H - 0.2, 0, F.hl + corn, H - 0.2, corn, -F.hl - corn, H - 0.2, corn]);
    if (!MID) { W.surf(kind, shade(rgb, 1.02)); fquad(W, [-F.hl - corn, H + 0.75, corn, F.hl + corn, H + 0.75, corn, F.hl, H + 0.75, 0, -F.hl, H + 0.75, 0]); }
  }
  // a stone cumba (bay window) over the street, iron balconies
  face(0, hw, hd);
  const bw = b.w / nbF;
  if (cumba) {
    const n = Math.min(2, nbF - 2) || 1, i0 = (nbF - n) >> 1, u0 = -hw + i0 * bw, u1 = u0 + n * bw, d = 0.7, y0 = fh + 0.2, y1 = H - 0.4;
    W.fac(up, upRgb, 0.55, upKind); fq(W, u0, u1, y0, y1, d, 30, 30 + n, 1, fl);
    const ax = F.px + F.tx * u0, az = F.pz + F.tz * u0, bx = F.px + F.tx * u1, bz = F.pz + F.tz * u1;
    W.wall(ax, az, ax + F.nx * d, az + F.nz * d, y0, y1, 36, 36.25, 1, fl); W.wall(bx + F.nx * d, bz + F.nz * d, bx, bz, y0, y1, 37, 37.25, 1, fl);
    W.surf(kind, shade(rgb, 0.85)); fquad(W, [u0, y0, 0, u1, y0, 0, u1, y0, d, u0, y0, d]);
    W.surf(kind, rgb); fquad(W, [u0, y1, d, u1, y1, d, u1, y1, 0, u0, y1, 0]);
  }
  if (bal && !MID) { // stone balcony with an iron railing on the piano nobile
    const n = cumba ? 1 : Math.min(3, nbF), i0 = cumba ? 0 : (nbF - n) >> 1, u0 = -hw + i0 * bw + 0.25, u1 = -hw + (i0 + n) * bw - 0.25;
    balcony(W, u0, u1, fh, 0.9, shade(rgb, 1.05), kind, 1, 0);
    if (cumba) { balcony(W, hw - bw + 0.25, hw - 0.25, fh, 0.9, shade(rgb, 1.05), kind, 1, 30); }
  }
  // shop signs above the arches (POI shops keep a clean frontage for buildingShopfronts)
  if (shop && !b.poi && !MID) for (let i = 0; i < nbF; i++) if (R() < 0.75) panel(W, shopSign(), -hw + (i + 0.5) * bw, fh * 0.92, Math.min(bw * 0.7, 2.6), 0.04);
  if (b.poi === 'gun_shop') { sign(W, SIGNS.poi.gun_shop, -hw + (b.w - bw) / 2, fh + 0.9, Math.min((b.w - bw) * 0.7, 4.6), 0.24); neon(W, -hw + 0.3, hw - bw - 0.3, fh - 0.3, fh - 0.18, 0.1, C('#ffb347')); }
  if (shop && !b.poi && !MID) for (let i = 0; i < nbF; i++) if (R() < 0.3) awning(W, -hw + i * bw + 0.3, -hw + (i + 1) * bw - 0.3, fh * 0.8, (R() * 4) | 0);
  // roof
  seedR(b.seed ^ 0x51ed27);
  if (mr === 'hip') pitched(W, 'hip', hw - 0.1, hd - 0.1, H + 0.35, Math.min(hw, hd) * 0.3, 0, 'roof', roofRgb, kind, rgb, true);
  else if (mr === 'gable') pitched(W, 'gable', hw - 0.1, hd - 0.1, H + 0.35, Math.min(hd, 6) * 0.5, 0, 'roof', roofRgb, kind, rgb, true);
  else if (mr === 'mansard') mansard(W, hw - 0.1, hd - 0.1, H + 0.35, Math.min(3, fh), 1.2, roofRgb, rgb, kind, 0.55, true);
  else if (CTX.v && CTX.v.par > 0) flatTop(W, 0, 0, hw - 0.05, hd - 0.05, H + 0.35, CTX.v.par, flat, kind, shade(rgb, 1.04), true);
  else { W.surf('conc', flat); W.top(-hw, hw, -hd, hd, H + 0.35); }
  if (!MID) { // chimney rows on the party walls (Pera's signature), dishes, a tank
    for (const sx of [-1, 1]) { const n = 1 + ((R() * 3) | 0); for (let i = 0; i < n; i++) { const zc = -hd + 1 + ((i + 0.5) * (hd * 2 - 2)) / n; W.surf(kind, shade(rgb, 0.82)); W.box(sx * (hw - 0.5) - 0.35, sx * (hw - 0.5) + 0.35, H, H + 2.2 + R() * 0.6, zc - 0.45, zc + 0.45); } }
    roofClutter(W, hw, hd, H + 0.35, rgb, kind, mr === 'flat' ? 1 : 0, 0, 1 + ((R() * 2) | 0), 0);
  }
}

// ---------------------------------------------------------------- hotels
function genHotel(W, b, det) {
  seedR(b.seed);
  const hw = b.w / 2, hd = b.d / 2, H = b.height, fl = Math.max(2, b.floors), fh = H / fl, rgb = jitter(palPick(PAL.hotel)), sg = R(), signI = 4 + ((R() * 3) | 0), neonC = pick(PAL.led);
  const club = b.poi === 'beach_club';
  if (!det) { ring(W, 0, 0, hw, hd, 0, H, T.HOTEL, fl, 0, rgb, 0.6, 'plaster'); flatTop(W, 0, 0, hw, hd, H, 0, ROOFGREY); return; }
  for (let s = 0; s < 4; s++) { face(s, hw, hd); W.fac(T.HOTEL_G, rgb, undefined, 'plaster'); fq(W, -F.hl, F.hl, 0, fh, 0, s * 40, s * 40 + bays(F.hl * 2, 3.6), 0, 1); }
  ring(W, 0, 0, hw, hd, fh, H, T.HOTEL, fl - 1, 1, rgb, 0.6, 'plaster');
  flatTop(W, 0, 0, hw, hd, H, 1.1, ROOFGREY, 'plaster', rgb, true);
  if (!MID) for (const s of [0, 2]) { // continuous balconies with glass balustrades and privacy fins
    face(s, hw, hd); const nb = bays(b.w, 3.6), bw = b.w / nb;
    for (let f = 1; f < fl; f++) {
      const y = f * fh;
      W.surf('plaster', rgb); fbox(W, -hw, hw, y - 0.16, y, 0, 1.5, 0);
      W.fac(T.GLASSRAIL, WHITE, 0); fq(W, -hw, hw, y, y + 1.05, 1.47, 0, nb, 0, 1);
    }
    W.surf('plaster', rgb);
    for (let i = 0; i <= nb; i += 2) fbox(W, -hw + i * bw - 0.09, -hw + i * bw + 0.09, fh, H, 0, 1.5);
  }
  seedR(b.seed ^ 0x51ed27);
  face(0, hw, hd);
  W.surf('plaster', rgb); fbox(W, -5, 5, fh - 0.45, fh - 0.1, 0, 4.2, 0); fbox(W, -4.7, -4.3, 0, fh - 0.45, 3.6, 4); fbox(W, 4.3, 4.7, 0, fh - 0.45, 3.6, 4);
  neon(W, -5, 5, fh - 0.4, fh - 0.2, 4.22, neonC);
  W.surf('plaster', rgb); W.box(-2.2, 2.2, H, H + 2.8, -hd + 0.8, -hd + 5);
  plant(W, hw, hd, H, 2);
  if (club) { sign(W, SIGNS.poi.beach_club, 0, H + 2.2, 11, 0.3, true); for (let s = 0; s < 4; s++) { face(s, hw, hd); neon(W, -F.hl, F.hl, H + 0.75, H + 1.0, 0.05, C('#35e0ff')); neon(W, -F.hl, F.hl, fh - 0.2, fh - 0.05, 1.55, C('#ff3b9a')); } }
  else if (sg < 0.7) roofSign(W, SIGNS.roof[signI], hw, hd, H + 1.1, Math.min(hw * 1.2, 13));
}

// ---------------------------------------------------------------- villas: wooden köşk / yalı or a modern stucco villa
function genVilla(W, b, det) {
  seedR(b.seed);
  const water = CTX.water >= 0, z = CTX.zone;
  if (b.poi === 'baron_villa' || water || R() < (z in WOOD_ZONES ? 0.7 : 0.45)) { genWood(W, b, det, water); return; }
  seedR(b.seed ^ 0x77);
  const hw = b.w / 2, hd = b.d / 2, H = b.height, fl = Math.max(1, b.floors), fh = H / fl, rgb = jitter(palPick(PAL.villa)), roofRgb = palPick(PAL.roof), rh = Math.min(hw, hd) * 0.4;
  const type = b.roof === 'gable' ? 'gable' : 'hip';
  if (!det) { ring(W, 0, 0, hw, hd, 0, H, T.VILLA_W, fl, 0, rgb, 0.5, 'plaster'); pitched(W, type, hw, hd, H, rh, 0, 'roof', roofRgb, 'plaster', rgb, false); return; }
  for (let s = 0; s < 4; s++) { face(s, hw, hd); const nb = bays(F.hl * 2, 3.6); W.fac(s === 0 || s === 2 ? T.VILLA_G : T.VILLA_W, rgb, undefined, 'plaster'); fq(W, -F.hl, F.hl, 0, fh, 0, s * 40, s * 40 + nb, 0, 1); }
  if (fl > 1) ring(W, 0, 0, hw, hd, fh, H, T.VILLA_W, fl - 1, 1, rgb, 0.5, 'plaster');
  pitched(W, type, hw, hd, H, rh, 0.7, 'roof', roofRgb, 'plaster', rgb, true);
  seedR(b.seed ^ 0x51ed27);
  face(0, hw, hd);
  const pw = hw * 0.62, ph = fh;
  W.surf('plaster', rgb); fbox(W, -pw, pw, ph - 0.22, ph, 0, 2.6, 0);
  for (let i = 0; i < 3; i++) { const u = -pw + 0.25 + (i * (pw * 2 - 0.5)) / 2; fbox(W, u - 0.2, u + 0.2, 0, ph - 0.22, 2.1, 2.5); }
  if (fl > 1) { W.fac(T.GLASSRAIL, WHITE, 0); fq(W, -pw, pw, ph, ph + 1, 2.55, 0, Math.round(pw), 0, 1); }
  W.surf('plaster', shade(rgb, 0.92)); { const x = hw * 0.5, zc = -hd * 0.3; W.box(x - 0.45, x + 0.45, H, H + rh * 0.7 + 1.2, zc - 0.45, zc + 0.45); }
}

// ---------------------------------------------------------------- warehouses / factories
function genWarehouse(W, b, det) {
  seedR(b.seed);
  const hw = b.w / 2, hd = b.d / 2, H = b.height, rgb = pick(PAL.metal), rh = hd * 0.24, doors = 1 + ((R() * 3) | 0), stripe = pick(PAL.neon);
  const saw = !b.poi && b.w > 28 && R() < 0.45;
  if (saw) { genSawtooth(W, b, det); return; }
  ring(W, 0, 0, hw, hd, 0, H, T.WH, 1, 0, rgb, 0.3, 'metal');
  pitched(W, 'gable', hw, hd, H, rh, det ? 0.35 : 0, 'metal', METALROOF, 'metal', rgb, det);
  if (!det) return;
  seedR(b.seed ^ 0x51ed27);
  face(0, hw, hd);
  const nb = bays(b.w, 6), bw = b.w / nb, dh = Math.min(H * 0.8, 6.5);
  for (let i = 0; i < doors; i++) {
    const bay = Math.min(nb - 1, Math.max(0, Math.round(((i + 0.5) / doors) * nb - 0.5))), u0 = -hw + bay * bw;
    W.fac(T.WH_DOOR, rgb, 0.2, 'metal'); fq(W, u0, u0 + bw, 0, dh / 0.78, 0.06, 0, 1, 0, 1);
    W.surf('metal', shade(rgb, 0.8)); fbox(W, u0 - 0.2, u0 + bw + 0.2, dh / 0.78, dh / 0.78 + 0.25, 0, 2.2, 0);
  }
  W.fac(T.MECH, LIGHTM, 0); W.box(-hw * 0.7, hw * 0.7, H + rh - 0.1, H + rh + 0.6, -0.7, 0.7);
  W.fac(T.GLASSRAIL, WHITE, 0.5); // translucent roof lights
  for (const sz of [-1, 1]) for (let i = 0; i < 3; i++) {
    const x = (-0.6 + i * 0.6) * hw, z0 = sz * hd * 0.75, z1 = sz * hd * 0.3, ya = H + rh * 0.25 + 0.06, yb = H + rh * 0.7 + 0.06;
    if (sz > 0) W.quad(x - 1.5, ya, z0, x + 1.5, ya, z0, x + 1.5, yb, z1, x - 1.5, yb, z1, 0, 0, 1, 0, 1, 2, 0, 2);
    else W.quad(x + 1.5, ya, z0, x - 1.5, ya, z0, x - 1.5, yb, z1, x + 1.5, yb, z1, 0, 0, 1, 0, 1, 2, 0, 2);
  }
  if (b.poi === 'warehouse_13') { sign(W, SIGNS.poi.warehouse_13, 0, H + rh * 0.3, Math.min(b.w * 0.24, 22), 0.2); neon(W, -hw, hw, H - 0.5, H - 0.25, 0.08, C('#ffb347')); }
  else { W.fac(T.WHITE, stripe, 0); fq(W, -hw, hw, H - 0.9, H - 0.45, 0.05, 0, 1, 0, 1); }
}
/** Brick factory shed with a sawtooth roof (north lights), a chimney on some. */
function genSawtooth(W, b, det) {
  seedR(b.seed ^ 0x5a5a);
  const hw = b.w / 2, hd = b.d / 2, H = b.height * 0.85, n = Math.max(3, Math.round(b.w / 8)), tw = b.w / n, th = Math.min(4, tw * 0.45), metal = pick(PAL.metal);
  ring(W, 0, 0, hw, hd, 0, H, T.FACT, 1, 0, WHITE, 0.35, null);
  for (let i = 0; i < n; i++) {
    const x0 = -hw + i * tw, x1 = x0 + tw;
    W.surf('metal', metal); W.quad(x0, H, hd, x1, H + th, hd, x1, H + th, -hd, x0, H, -hd);
    W.fac(T.SAW, WHITE, 0.3); W.quad(x1, H + th, hd, x1, H, hd, x1, H, -hd, x1, H + th, -hd, 0, 1, 0, 0, b.d / 3, 0, b.d / 3, 1);
    W.surf('brick', C('#b0705a'));
    W.tri(x0, H, hd, x1, H, hd, x1, H + th, hd); W.tri(x1, H, -hd, x0, H, -hd, x1, H + th, -hd);
  }
  if (!det) return;
  seedR(b.seed ^ 0x51ed27);
  face(0, hw, hd); const bw = b.w / bays(b.w, 6);
  W.fac(T.WH_DOOR, metal, 0.2, 'metal'); fq(W, -bw / 2, bw / 2, 0, Math.min(H * 0.8, 6.5) / 0.78, 0.06, 0, 1, 0, 1);
  if (!MID && R() < 0.55) { const x = hw * (R() - 0.5), z = -hd - 2.2; W.surf('brick', C('#b0705a')); W.box(x - 1, x + 1, 0, H + 14 + R() * 8, z - 1, z + 1); }
  if (!MID) { W.fac(T.WHITE, pick(PAL.neon), 0); fq(W, -hw, hw, H - 0.6, H - 0.3, 0.05, 0, 1, 0, 1); }
}

// ---------------------------------------------------------------- workshops
function genWorkshop(W, b, det) {
  seedR(b.seed);
  const hw = b.w / 2, hd = b.d / 2, H = b.height, rgb = jitter(pick(PAL.work)), k = R(), kind = k < 0.4 ? 'old' : k < 0.7 ? 'brick' : 'block', rh = hd * 0.28;
  const sg = R(), signI = (R() * SIGNS.work.length) | 0, metal = pick(PAL.metal), gable = b.roof === 'gable';
  if (!det) {
    ring(W, 0, 0, hw, hd, 0, H, T.WS, 1, 0, rgb, 0.4, kind);
    if (gable) pitched(W, 'gable', hw, hd, H, rh, 0, 'metal', metal, kind, rgb, false); else flatTop(W, 0, 0, hw, hd, H, 0, ROOFGREY);
    return;
  }
  const nbF = bays(b.w, 4.5), nd = Math.min(nbF - 1, b.poi ? 3 : 1 + ((R() * 2.4) | 0)) || 1, d0 = (nbF - nd) >> 1;
  for (let s = 0; s < 4; s++) {
    face(s, hw, hd); const nb = bays(F.hl * 2, 4.5), cols = [];
    for (let i = 0; i < nb; i++) cols.push(s === 0 && i >= d0 && i < d0 + nd ? T.ROLL : adj(s) ? T.FIRE : T.WS);
    columns(W, cols, -F.hl, F.hl, 0, H, 0, 1, 0, rgb, kind);
  }
  if (gable) pitched(W, 'gable', hw, hd, H, rh, 0.4, 'metal', metal, kind, rgb, true);
  else { flatTop(W, 0, 0, hw, hd, H, 0.6, ROOFGREY, kind, rgb, true); seedR(b.seed ^ 0x51ed27); plant(W, hw, hd, H, 1 + ((R() * 2) | 0)); roofClutter(W, hw, hd, H, rgb, kind, 1, 0, 1, 0); }
  face(0, hw, hd);
  const poiSign = b.poi && SIGNS.poi[b.poi];
  if (poiSign || sg < 0.7) { // fascia above the doors carrying the sign
    const fw = poiSign ? Math.min(b.w * 0.8, 15) : 7.5, fhh = poiSign ? fw / 2 + 0.5 : fw / 4 + 0.5;
    W.surf('metal', poiSign ? DARKC : shade(metal, 0.7)); fbox(W, -fw / 2 - 0.3, fw / 2 + 0.3, H - 0.3, H - 0.3 + fhh, -0.3, 0.12, 0);
    sign(W, poiSign || SIGNS.work[signI], 0, H - 0.3 + fhh / 2, fw, 0.36);
    if (b.poi === 'respray') ['#ff3b30', '#ff9500', '#ffd60a', '#34c759', '#0a84ff', '#bf5af2'].forEach((c, i) => neon(W, -hw, hw, H - 0.5 - i * 0.16, H - 0.36 - i * 0.16, 0.06, C(c)));
    else if (b.poi) neon(W, -hw, hw, H - 0.55, H - 0.38, 0.06, C('#ffd23f'));
  }
}

// ---------------------------------------------------------------- civic
function genCivic(W, b, det) {
  seedR(b.seed);
  const hw = b.w / 2, hd = b.d / 2, H = b.height, fl = Math.max(2, b.floors), fh = H / fl, hosp = /^hospital/.test(b.poi || ''), rgb = hosp ? C('#f4f2ee') : STONE;
  const accent = hosp ? C('#ff2a2a') : C('#3a7bff');
  if (!det) { ring(W, 0, 0, hw, hd, 0, H, T.CIV_W, fl, 0, rgb, 0.6, 'stone'); flatTop(W, 0, 0, hw, hd, H, 0, ROOFGREY); return; }
  for (let s = 0; s < 4; s++) { face(s, hw, hd); const nb = bays(F.hl * 2, 4), mid = nb >> 1, cols = []; for (let i = 0; i < nb; i++) cols.push(s === 0 && Math.abs(i - mid) <= 1 ? T.CIV_D : T.CIV_G); columns(W, cols, -F.hl, F.hl, 0, fh, 0, 1, 0, rgb, 'stone'); }
  ring(W, 0, 0, hw, hd, fh, H, T.CIV_W, fl - 1, 1, rgb, 0.6, 'stone');
  flatTop(W, 0, 0, hw, hd, H, 1.2, ROOFGREY, 'stone', rgb, true);
  for (let s = 0; s < 4; s++) { face(s, hw, hd); W.fac(T.CORNICE, rgb, 0, 'stone'); fq(W, -F.hl - 0.35, F.hl + 0.35, H - 0.5, H + 0.1, 0.35, 0, bays(F.hl * 2, 2), 0, 1); }
  seedR(b.seed ^ 0x51ed27);
  face(0, hw, hd);
  const pw = hosp ? 12 : 11, ph = hosp ? fh : fh * 2;
  W.surf('stone', rgb); fbox(W, -pw, pw, ph, ph + 1.1, 0, 5, 0);
  for (let i = 0; i < 6; i++) { const u = -pw + 0.6 + (i * (pw * 2 - 1.2)) / 5; fbox(W, u - 0.45, u + 0.45, 0, ph, 4, 4.9); }
  if (!hosp) { W.surf('stone', rgb); fquad(W, [-pw, ph + 1.1, 5, pw, ph + 1.1, 5, 0, ph + 4, 5, 0, ph + 4, 5]); W.surf('roof', PAL.roof[0]); fquad(W, [-pw, ph + 1.1, 5, 0, ph + 4, 5, 0, ph + 4, 0, -pw, ph + 1.1, 0]); fquad(W, [0, ph + 4, 5, pw, ph + 1.1, 5, pw, ph + 1.1, 0, 0, ph + 4, 0]); }
  sign(W, SIGNS.poi[(b.poi || '').replace(/_\d+$/, '')] || SIGNS.roof[0], 0, hosp ? H + 5.3 : H + 3.9, hosp ? 16 : 10, -1, true);
  if (hosp) { sign(W, SIGNS.emergency, 0, ph + 0.55, 4, 5.06, true); W.fac(T.DARK, WHITE, 0); }
  { const sx = hosp ? 7.5 : 4.5; W.fac(T.DARK, WHITE, 0); W.box(-sx, -sx + 0.5, H, H + 1.4, hd - 1.3, hd - 0.9); W.box(sx - 0.5, sx, H, H + 1.4, hd - 1.3, hd - 0.9); }
  for (let s = 0; s < 4; s++) { face(s, hw, hd); neon(W, -F.hl, F.hl, H + 0.75, H + 1.0, 0.04, accent); }
  neon(W, -pw, pw, ph + 0.1, ph + 0.3, 5.04, accent);
  plant(W, hw, hd, H, 3);
}

const GEN = { tower: genTower, office: genOffice, apartment: genApartment, oldtown: genOld, shop: genOld, hotel: genHotel, villa: genVilla, warehouse: genWarehouse, workshop: genWorkshop, civic: genCivic };

/** → null, or (far shells of composite / construction-site variants) collider parts for buildings.js:
 *    [{ b, v0, v1 }] (a sub-building and its vertex range in W) | [{ lbox: [x0, x1, y0, y1, z0, z1] }] (box in b's frame). */
export function genBuilding(W, b0, det, ctx) {
  const cx = ctx || NOCTX, b = cx.eb || b0, V = cx.v || null;
  W.place(b.x, b.z, b.yaw, b.seed, V ? V.age : 0);
  if (b.roof === 'dome') {
    const hw = b.w / 2, hd = b.d / 2, fl = Math.max(1, b.floors);
    ring(W, 0, 0, hw, hd, 0, b.height, T.CIV_W, fl, 0, STONE, 0.5, 'stone'); dome(W, hw, hd, b.height, C('#9fb0b4'));
    return null;
  }
  MID = det === 'mid'; CTX = cx; HIDE = det ? 0 : cx.hide | 0;
  try {
    if (V && V.mass && V.mass !== 'rect') { const parts = genVariant(W, b, !!det, cx); if (parts !== undefined) return parts; }
    (GEN[b.style] || genOffice)(W, b, !!det);
  } finally { MID = false; CTX = NOCTX; HIDE = 0; }
  return null;
}
/** Generate a sub-building (composite variants) with its own context; keeps the caller's MID / CTX. */
export function genSub(W, sb, det, sctx) {
  const keep = CTX, kh = HIDE;
  W.place(sb.x, sb.z, sb.yaw, sb.seed, sctx && sctx.v ? sctx.v.age : 0);
  CTX = sctx || NOCTX; HIDE = 0;
  try { (GEN[sb.style] || genOffice)(W, sb, det); } finally { CTX = keep; HIDE = kh; }
}
/** Helpers shared with buildingVariety.js (same module state: seeded R, current face F, MID / CTX). */
export const GH = {
  R, seedR, pick, C, CM, PAL, T, SIGNS, shade, lighten, jitter, face, F, fq, fbox, fquad, ring, columns, flatTop, pitched, roofClutter, balcony, awning,
  panel, shopSign, acOn, bays, neon, sign, mansard, cafeTables, palPick, adj,
  get MID() { return MID; }, get CTX() { return CTX; }, WHITE, ROOFGREY, LIGHTM, DARKC, STONE, RED,
};

export function colliderHeight(b) {
  if (b.roof === 'gable' || b.roof === 'hip') return b.height + Math.min(b.w, b.d) * 0.1;
  return b.height + (b.roof === 'dome' ? Math.min(b.w, b.d) * 0.3 : 0.8);
}
