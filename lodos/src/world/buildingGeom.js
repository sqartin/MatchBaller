// Building geometry: a growable merged-mesh writer and the per-style generators (towers, offices, apartments, old town,
// hotels, villas, warehouses, workshops, civic). Everything is written in building-local space (front = +Z, see layout.js)
// and transformed by the writer. No three.js objects here; buildings.js turns writers into BufferGeometry.
//
// API: new MeshWriter(photo)   photo = photographic surface arrays are available (see buildingAtlas.js)
//        .place(x, z, yaw, seed) · counts nv / ni · typed arrays pos, nrm (int8), uv, suv, col (uint8 linear), fx, idx
//      genBuilding(W, b, detail)   detail = true: full near mesh; 'mid': the near mesh without balconies, signs, neon,
//                                  roof plant / solar heaters / roof signs and parapets (mid LOD, core/lod.js);
//                                  false: far LOD shell (same silhouette, a few quads)
//      colliderHeight(b)           height of the static box that represents the building
// Vertex attributes: uv = facade cell coordinates (bay, floor) or tile uv; suv = surface uv in tile repeats (real scale);
//   fx = (tile layer, per-building hash seed, lit: ≥ 0 lit-window fraction | −1 sign glowing at night | −2 always glowing,
//         photographic surface slot or −1).
import { TILES as T, SIGNS, SLOT_SIZE } from './buildingAtlas.js';

const C = (hex) => { const n = parseInt(hex.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255].map((v) => { const c = v / 255; return Math.round(255 * (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4))); }); };
const PAL = {
  old: ['#f2ead8', '#efe0c0', '#e9c98c', '#e2b574', '#dea27c', '#e8d6c4', '#f4f0e6', '#d9b99a', '#cfdde2', '#e6c2a8', '#f0d9a8', '#c9d6c0', '#f6f2ea', '#e3a88a'].map(C),
  roof: ['#b5543a', '#a94b34', '#c0623f', '#9c4630', '#b86a48'].map(C),
  glass: ['#8fb4d6', '#7fc3c8', '#aebfd0', '#d8b48c', '#6d8faf', '#9fe0e8', '#c7d3df', '#5f8f9f', '#b0c8b8'].map(C),
  office: ['#e6e0d4', '#d9d4c8', '#cfd6da', '#e9dcc4', '#c9c2b4', '#f0ece4'].map(C),
  apt: ['#f0e6cc', '#f4dca0', '#e9b79a', '#cfe0c0', '#dcdcd8', '#f6f2ea', '#e8c8a8', '#c9d8e2', '#f0cfa0'].map(C),
  hotel: ['#fbf8f2', '#f6ecd8', '#f4dcc8', '#eef2f4', '#f9e9c9'].map(C),
  villa: ['#fbf9f4', '#f4ecdc', '#f2dfd0', '#f8f0d8', '#eef0ea'].map(C),
  metal: ['#9aa7b0', '#7f97a8', '#a8b0a0', '#b46a4a', '#c9c2b0', '#5f7f8f', '#8a9a7a', '#b9b9b4'].map(C),
  work: ['#d8d0c0', '#c9bfae', '#b8c0c0', '#d9c8a8', '#c0a890', '#e0dcd0'].map(C),
  neon: ['#ff3b6b', '#35e0ff', '#ffd23f', '#7dff6a', '#ff8a2a', '#c77dff', '#ffffff'].map(C),
};
const WHITE = [255, 255, 255], ROOFGREY = C('#b9b4a8'), METALROOF = C('#c2c6c8'), STONE = C('#f0e8d6'), DARKC = C('#3a3d42'), LIGHTM = C('#d9dcde'), RED = C('#ff2a1a');
const SURF = {
  plaster: [T.PLASTER, 0, 0], old: [T.PLASTER, 1, 0], brick: [T.PLASTER, 2, 1], roof: [T.ROOFTILE, 3, 1], metal: [T.CORR, 4, 0],
  block: [T.CONCRETE, 5, 0], conc: [T.CONCRETE, 6, 0], stone: [T.STONE, 5, 0],
};
const LIT = new Map([[T.OT_SHOP_A, 0.92], [T.OT_SHOP_B, 0.92], [T.SHOP_M, 0.95], [T.HOTEL_G, 1], [T.CW_G, 1], [T.OFF_G, 0.8], [T.CIV_D, 1], [T.APT_G, 0.9], [T.OT_DOOR, 0.35], [T.ROLL, 0.3], [T.WH, 0.3], [T.WS, 0.4]]);

// ---------------------------------------------------------------- writer
export class MeshWriter {
  constructor(photo = false, cap = 1024) {
    this.photo = photo; this.cap = cap; this.icap = cap * 2; this.nv = 0; this.ni = 0;
    this.pos = new Float32Array(cap * 3); this.nrm = new Int8Array(cap * 3); this.uv = new Float32Array(cap * 2); this.suv = new Float32Array(cap * 2);
    this.col = new Uint8Array(cap * 3); this.fx = new Float32Array(cap * 4); this.idx = new Uint32Array(this.icap);
    this.ox = 0; this.oz = 0; this.c = 1; this.s = 0; this.seed = 0; this.su = 0;
    this.layer = 0; this.rgb = WHITE; this.lit = 0; this.slot = -1; this.own = 1;
  }
  place(x, z, yaw, seed) { this.ox = x; this.oz = z; this.c = Math.cos(yaw); this.s = Math.sin(yaw); this.seed = (seed >>> 0) % 251; this.su = (seed >>> 0) % 17; }
  _grow() {
    const cap = this.cap * 2, g = (a, n, K) => { const b = new K(n); b.set(a); return b; };
    this.pos = g(this.pos, cap * 3, Float32Array); this.nrm = g(this.nrm, cap * 3, Int8Array); this.uv = g(this.uv, cap * 2, Float32Array);
    this.suv = g(this.suv, cap * 2, Float32Array); this.col = g(this.col, cap * 3, Uint8Array); this.fx = g(this.fx, cap * 4, Float32Array);
    this.cap = cap;
  }
  /** Facade / decal tile. kind = SURF key whose photographic slot backs the wall areas of the tile (or null). */
  fac(tile, rgb, lit, kind) {
    this.layer = tile.layer; this.lit = lit === undefined ? (LIT.get(tile) ?? 0.5) : lit; this.rgb = rgb; this.slot = -1; this._sz = tile.bw || 3;
    if (kind && this.photo) { const s = SURF[kind]; this.slot = s[1]; if (s[2]) this.rgb = lighten(rgb); }
    return this;
  }
  /** Plain surface (wall, roof, slab). */
  surf(kind, rgb) {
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
    this.fx[i * 4] = this.layer; this.fx[i * 4 + 1] = this.seed; this.fx[i * 4 + 2] = this.lit; this.fx[i * 4 + 3] = this.slot;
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
    const P = [x0, y0, z0, x1, y1, z1, x2, y2, z2, x3, y3, z3], U = [u0, v0, u1, v1, u2, v2, u3, v3], n = tri ? 3 : 4, a = this.nv;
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
const _l = [0, 0, 0];
let MID = false;                   // genBuilding(…, 'mid'): skip the small details below
function lighten(c) { _l[0] = 255 - (255 - c[0]) * 0.25; _l[1] = 255 - (255 - c[1]) * 0.25; _l[2] = 255 - (255 - c[2]) * 0.25; return [_l[0] | 0, _l[1] | 0, _l[2] | 0]; }
function shade(c, k) { return [Math.min(255, c[0] * k) | 0, Math.min(255, c[1] * k) | 0, Math.min(255, c[2] * k) | 0]; }

// ---------------------------------------------------------------- helpers
let _s = 1;
const seedR = (s) => { _s = s >>> 0; };
const R = () => { _s = (_s + 0x6d2b79f5) >>> 0; let t = _s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (a) => a[(R() * a.length) | 0];
const bays = (len, bw) => Math.max(1, Math.round(len / bw));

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
function fquad(W, a, U) {
  const p = [];
  for (let i = 0; i < 4; i++) p.push(F.px + F.tx * a[i * 3] + F.nx * a[i * 3 + 2], a[i * 3 + 1], F.pz + F.tz * a[i * 3] + F.nz * a[i * 3 + 2]);
  if (U) W.quad(...p, ...U); else W.quad(...p);
}
/** Four facade walls of a rect prism; tiles = one tile or [front, right, back, left]; nv floors starting at cell row v0. */
function ring(W, cx, cz, hw, hd, y0, y1, tiles, nv, v0, rgb, lit, kind) {
  for (let s = 0; s < 4; s++) {
    face(s, hw, hd, cx, cz);
    const t = tiles.length ? tiles[s] : tiles, nb = bays(F.hl * 2, t.bw);
    W.fac(t, rgb, lit, kind); fq(W, -F.hl, F.hl, y0, y1, 0, s * 40, s * 40 + nb, v0, v0 + nv);
  }
}
/** One storey of the current face with a tile per bay (runs of equal tiles are merged). */
function row(W, y0, y1, nb, pickTile, rgb, kind, v0 = 0) {
  const bw = (F.hl * 2) / nb; let i0 = 0, cur = pickTile(0, nb);
  for (let i = 1; i <= nb; i++) {
    const t = i < nb ? pickTile(i, nb) : null;
    if (t !== cur) { W.fac(cur, rgb, undefined, kind); fq(W, -F.hl + i0 * bw, -F.hl + i * bw, y0, y1, 0, F.s * 40 + i0, F.s * 40 + i, v0, v0 + 1); i0 = i; cur = t; }
  }
}
function flatTop(W, cx, cz, hw, hd, y, ph, roofRgb, kind, rgb, det) {
  W.surf('conc', roofRgb); W.top(cx - hw, cx + hw, cz - hd, cz + hd, y);
  if (!det || ph <= 0 || MID) return;
  W.surf(kind, rgb); const t = 0.3;
  W.box(cx - hw, cx + hw, y, y + ph, cz + hd - t, cz + hd); W.box(cx - hw, cx + hw, y, y + ph, cz - hd, cz - hd + t);
  W.box(cx - hw, cx - hw + t, y, y + ph, cz - hd + t, cz + hd - t); W.box(cx + hw - t, cx + hw, y, y + ph, cz - hd + t, cz + hd - t);
}
/** Pitched roof (ridge along the longer axis for hips, along X for gables) with eaves overhang ov. */
function pitched(W, type, hw, hd, y, rh, ov, roofKind, roofRgb, wallKind, wallRgb, det) {
  const a = hw + (type === 'hip' ? ov : 0), b = hd + ov, yr = y + rh;
  W.surf(roofKind, roofRgb);
  if (type === 'gable') {
    const ye = y - (ov * rh) / hd;
    W.quad(-a, ye, b, a, ye, b, a, yr, 0, -a, yr, 0); W.quad(a, ye, -b, -a, ye, -b, -a, yr, 0, a, yr, 0);
    W.surf(wallKind, wallRgb);
    W.tri(hw, y, hd, hw, y, -hd, hw, yr, 0); W.tri(-hw, y, -hd, -hw, y, hd, -hw, yr, 0);
    if (det && ov > 0) { W.bottom(-hw, hw, hd, b, ye); W.bottom(-hw, hw, -b, -hd, ye); }
    return;
  }
  const m = Math.min(hw, hd), ye = y - (ov * rh) / m;
  if (hw >= hd) {
    const r = hw - hd;
    W.quad(-a, ye, b, a, ye, b, r, yr, 0, -r, yr, 0); W.quad(a, ye, -b, -a, ye, -b, -r, yr, 0, r, yr, 0);
    W.tri(a, ye, b, a, ye, -b, r, yr, 0); W.tri(-a, ye, -b, -a, ye, b, -r, yr, 0);
  } else {
    const r = hd - hw;
    W.quad(a, ye, b, a, ye, -b, 0, yr, -r, 0, yr, r); W.quad(-a, ye, -b, -a, ye, b, 0, yr, r, 0, yr, -r);
    W.tri(-a, ye, b, a, ye, b, 0, yr, r); W.tri(a, ye, -b, -a, ye, -b, 0, yr, -r);
  }
  if (det && ov > 0) { W.surf(wallKind, wallRgb); W.bottom(-a, a, hd, b, ye); W.bottom(-a, a, -b, -hd, ye); W.bottom(-a, -hw, -hd, hd, ye); W.bottom(hw, a, -hd, hd, ye); }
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
/** Solar water heaters: the unmistakable Aegean roofscape. */
function solar(W, hw, hd, y, n) {
  if (MID) return;
  for (let i = 0; i < n; i++) {
    const x = (R() - 0.5) * (hw * 2 - 4), z = (R() - 0.5) * (hd * 2 - 4);
    W.fac(T.SOLAR, WHITE, 0); W.quad(x - 1, y + 0.25, z + 0.9, x + 1, y + 0.25, z + 0.9, x + 1, y + 1.3, z - 0.5, x - 1, y + 1.3, z - 0.5, 0, 0, 1, 0, 1, 1, 0, 1);
    W.fac(T.MECH, LIGHTM, 0); W.box(x - 0.9, x + 0.9, y + 1.15, y + 1.7, z - 1.0, z - 0.5, 0);
    W.fac(T.DARK, WHITE, 0); W.box(x - 0.95, x - 0.85, y, y + 1.3, z - 0.6, z - 0.5); W.box(x + 0.85, x + 0.95, y, y + 1.3, z - 0.6, z - 0.5);
  }
}

// ---------------------------------------------------------------- towers
function genTower(W, b, det) {
  seedR(b.seed);
  const hw = b.w / 2, hd = b.d / 2, H = b.height, variant = (R() * 4) | 0, glass = pick(PAL.glass), cw = [T.CW_A, T.CW_B, T.CW_C][(R() * 3) | 0];
  const crown = R(), sg = R(), neonC = pick(PAL.neon), signI = (R() * 4) | 0, lob = 7.4;
  const tiers = variant === 1 ? [[1, 0.66], [0.82, 1]] : variant === 2 ? [[1, 0.5], [0.86, 0.8], [0.7, 1]] : variant === 3 ? [[1, 0.9], [0.9, 1]] : [[1, 1]];
  let y0 = 0, v0 = 0, thw = hw, thd = hd;
  for (let i = 0; i < tiers.length; i++) {
    const y1 = H * tiers[i][1]; thw = hw * tiers[i][0]; thd = hd * tiers[i][0];
    const ys = i === 0 && det ? lob : y0, crownTier = variant === 3 && i === 1;
    const nv = Math.max(1, Math.round((y1 - ys) / 3.7));
    if (crownTier) ring(W, 0, 0, thw, thd, ys, y1, T.MECH, Math.max(1, Math.round((y1 - ys) / 3)), 0, LIGHTM, 0);
    else ring(W, 0, 0, thw, thd, ys, y1, cw, nv, v0, glass, 0.42, 'conc');
    v0 += nv;
    W.surf('conc', ROOFGREY); W.top(-thw, thw, -thd, thd, y1);
    if (det) {
      W.fac(T.MECH, cw === T.CW_B ? LIGHTM : DARKC, 0);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) W.box(sx * thw - 0.45, sx * thw + 0.45, ys, y1 + 0.9, sz * thd - 0.45, sz * thd + 0.45);
      for (let s = 0; s < 4; s++) { face(s, thw, thd); W.fac(T.DARK, LIGHTM, 0); fbox(W, -F.hl, F.hl, y1 - 0.1, y1 + 0.9, -0.3, 0.12); }
    }
    y0 = y1;
  }
  if (!det) return;
  for (let s = 0; s < 4; s++) {
    face(s, hw, hd); const nb = bays(F.hl * 2, 6);
    W.fac(T.CW_G, WHITE, 1); fq(W, -F.hl, F.hl, 0, lob, 0, s * 40, s * 40 + nb, 0, 1);
    W.surf('conc', LIGHTM); fbox(W, -F.hl - 1.2, F.hl + 1.2, lob - 0.45, lob, -0.2, 1.3, 0);
    if (s === 0) neon(W, -F.hl * 0.5, F.hl * 0.5, lob - 0.38, lob - 0.12, 1.34, neonC);
  }
  seedR(b.seed ^ 0x51ed27);
  const top = H;
  W.fac(T.MECH, LIGHTM, 0); W.box(-thw * 0.45, thw * 0.45, top, top + 4.2, -thd * 0.45, thd * 0.45);
  if (crown < 0.6) for (let s = 0; s < 4; s++) { face(s, thw, thd); neon(W, -F.hl, F.hl, top + 0.15, top + 0.75, 0.16, neonC); }
  if (crown > 0.35) {
    const ah = 9 + R() * 16;
    W.fac(T.DARK, WHITE, 0); W.box(-0.28, 0.28, top + 4.2, top + 4.2 + ah, -0.28, 0.28);
    W.fac(T.WHITE, RED, -2); W.box(-0.5, 0.5, top + 4.2 + ah, top + 5 + ah, -0.5, 0.5, 0);
  }
  if (sg < 0.34) roofSign(W, SIGNS.roof[signI], thw, thd, top + 4.2, Math.min(thw * 1.5, 16));
}

// ---------------------------------------------------------------- offices
function genOffice(W, b, det) {
  seedR(b.seed);
  const hw = b.w / 2, hd = b.d / 2, H = b.height, fl = Math.max(1, b.floors), fh = H / fl, rgb = pick(PAL.office);
  const up = [T.OFF_BAND, T.OFF_GRID, T.CW_C, T.OFF_BAND][(R() * 4) | 0], kind = ['plaster', 'conc', 'block'][(R() * 3) | 0], core = R() < 0.45, sg = R(), signI = (R() * 4) | 0, neonC = pick(PAL.neon);
  const tint = up === T.CW_C ? pick(PAL.glass) : rgb;
  if (!det) { ring(W, 0, 0, hw, hd, 0, H, up, fl, 0, tint, 0.4, kind); flatTop(W, 0, 0, hw, hd, H, 0, ROOFGREY); return; }
  for (let s = 0; s < 4; s++) { face(s, hw, hd); row(W, 0, fh, bays(F.hl * 2, 3.6), () => T.OFF_G, rgb, kind); }
  ring(W, 0, 0, hw, hd, fh, H, up, fl - 1, 1, tint, 0.4, kind);
  flatTop(W, 0, 0, hw, hd, H, 1, ROOFGREY, kind, rgb, true);
  seedR(b.seed ^ 0x51ed27);
  face(0, hw, hd);
  W.fac(T.DARK, LIGHTM, 0); fbox(W, -3.2, 3.2, fh - 0.5, fh - 0.2, 0, 2.4, 0); neon(W, -3.2, 3.2, fh - 0.45, fh - 0.25, 2.42, neonC);
  if (core) { const u = (R() < 0.5 ? -1 : 1) * hw * 0.55; W.surf(kind, shade(rgb, 0.82)); fbox(W, u - 2.6, u + 2.6, 0, H + 2.8, -1, 0.9); }
  plant(W, hw, hd, H, 1 + ((R() * 3) | 0));
  if (sg < 0.16 && fl >= 6) roofSign(W, SIGNS.roof[signI], hw, hd, H, Math.min(hw * 1.3, 12));
}

// ---------------------------------------------------------------- apartments
function balconies(W, hw, hd, fh, fl, rgb, kind, glassRail, groups) {
  if (MID) return;
  for (const s of [0, 2]) {
    face(s, hw, hd);
    const gw = (hw * 2) / groups;
    for (let f = 1; f < fl; f++) for (let g = 0; g < groups; g++) {
      const u0 = -hw + g * gw + gw * 0.12, u1 = -hw + (g + 1) * gw - gw * 0.12, y = f * fh;
      W.surf(kind, rgb); fbox(W, u0, u1, y - 0.14, y, 0, 1.25, 0);
      if (glassRail) { W.fac(T.GLASSRAIL, WHITE, 0); fq(W, u0, u1, y, y + 1, 1.22, 0, Math.round((u1 - u0) / 2), 0, 1); }
      else fbox(W, u0, u1, y, y + 0.95, 1.13, 1.25);
    }
  }
}
function genApartment(W, b, det) {
  seedR(b.seed);
  const hw = b.w / 2, hd = b.d / 2, H = b.height, fl = Math.max(2, b.floors), fh = H / fl, rgb = pick(PAL.apt), shops = R() < 0.4, groups = R() < 0.5 ? 2 : 3;
  const glassRail = R() < 0.35, roofRgb = pick(PAL.roof), rh = Math.min(hw, hd) * 0.38, kind = R() < 0.8 ? 'plaster' : 'conc';
  const lit = b.poi === 'safehouse' ? 0.7 : 0.55;
  if (!det) {
    ring(W, 0, 0, hw, hd, 0, H, [T.APT_A, T.APT_B, T.APT_A, T.APT_B], fl, 0, rgb, lit, kind);
    if (b.roof === 'hip') pitched(W, 'hip', hw, hd, H, rh, 0, 'roof', roofRgb, kind, rgb, false); else flatTop(W, 0, 0, hw, hd, H, 0, ROOFGREY);
    return;
  }
  for (let s = 0; s < 4; s++) {
    face(s, hw, hd); const nb = bays(F.hl * 2, 3.4), mid = nb >> 1;
    row(W, 0, fh, nb, (i) => (s === 0 ? (i === mid ? T.APT_G : shops ? T.SHOP_M : T.APT_B) : T.APT_B), s === 0 ? shade(rgb, 0.9) : rgb, kind);
  }
  ring(W, 0, 0, hw, hd, fh, H, [T.APT_A, T.APT_B, T.APT_A, T.APT_B], fl - 1, 1, rgb, lit, kind);
  balconies(W, hw, hd, fh, fl, shade(rgb, 0.93), kind, glassRail, groups);
  seedR(b.seed ^ 0x51ed27);
  if (b.roof === 'hip') pitched(W, 'hip', hw, hd, H, rh, 0.6, 'roof', roofRgb, kind, rgb, true);
  else {
    flatTop(W, 0, 0, hw, hd, H, 0.8, ROOFGREY, kind, rgb, true);
    W.surf(kind, rgb); W.box(-1.8, 1.8, H, H + 2.6, -hd + 0.6, -hd + 4.2);
    solar(W, hw, hd, H, 2 + ((R() * 4) | 0));
  }
  face(0, hw, hd); W.fac(T.DARK, LIGHTM, 0); fbox(W, -2, 2, fh - 0.45, fh - 0.25, 0, 1.5, 0);
  if (shops) { const e = SIGNS.shop[(R() * SIGNS.shop.length) | 0]; sign(W, e, (R() < 0.5 ? -1 : 1) * hw * 0.55, fh - 0.5, 3.2, 0.2); }
}

// ---------------------------------------------------------------- old town houses and shops
function genOld(W, b, det) {
  seedR(b.seed);
  const hw = b.w / 2, hd = b.d / 2, H = b.height, fl = Math.max(1, b.floors), fh = H / fl, rgb = pick(PAL.old), k = R(), kind = k < 0.6 ? 'plaster' : k < 0.95 ? 'old' : 'brick';
  const up = [T.OT_A, T.OT_B, T.OT_C][(R() * 3) | 0], roofRgb = pick(PAL.roof), shop = b.style === 'shop' || !!b.poi, rh = Math.min(hw, hd) * 0.45;
  const type = b.roof === 'gable' ? 'gable' : 'hip', cumba = !shop && fl >= 2 && R() < 0.45, awn = R(), awnK = (R() * 4) | 0, blade = R(), neonC = pick(PAL.neon);
  if (!det) { ring(W, 0, 0, hw, hd, 0, H, up, fl, 0, rgb, 0.55, kind); pitched(W, type, hw, hd, H, rh, 0, 'roof', roofRgb, kind, rgb, false); return; }
  const nbF = bays(b.w, 3.2), doorBay = shop ? nbF - 1 : nbF >> 1;
  for (let s = 0; s < 4; s++) {
    face(s, hw, hd);
    row(W, 0, fh, bays(F.hl * 2, 3.2), (i) => (s === 0 ? (i === doorBay ? T.OT_DOOR : shop ? (i & 1 ? T.OT_SHOP_B : T.OT_SHOP_A) : T.OT_GWIN) : T.OT_GWIN), rgb, kind);
  }
  if (fl > 1) ring(W, 0, 0, hw, hd, fh, H, up, fl - 1, 1, rgb, 0.55, kind);
  pitched(W, type, hw, hd, H, rh, 0.55, 'roof', roofRgb, kind, shade(rgb, 0.92), true);
  seedR(b.seed ^ 0x51ed27);
  // chimney
  { const x = (R() - 0.5) * hw, z = (R() < 0.5 ? -1 : 1) * hd * 0.35; W.surf(kind, shade(rgb, 0.9)); W.box(x - 0.4, x + 0.4, H, H + rh * 0.65 + 1.3, z - 0.4, z + 0.4); }
  face(0, hw, hd);
  const bw = b.w / nbF;
  if (cumba) { // projecting timber-framed bay window
    const u0 = -hw + (nbF >> 1) * bw, y0 = fh + 0.1, y1 = H - 0.25;
    W.surf(kind, shade(rgb, 0.96)); fbox(W, u0 + 0.15, u0 + bw - 0.15, y0, y1, 0, 0.85, 0);
    W.fac(up, shade(rgb, 0.96), 0.6, kind); fq(W, u0 + 0.15, u0 + bw - 0.15, y0, y1, 0.86, 90, 91, 1, fl);
    W.surf('roof', roofRgb); fquad(W, [u0, y1, 1.1, u0 + bw, y1, 1.1, u0 + bw, y1 + 0.45, 0, u0, y1 + 0.45, 0]);
    W.surf(kind, shade(rgb, 0.8)); fbox(W, u0 + 0.15, u0 + bw - 0.15, y0 - 0.18, y0, 0, 0.95, 0);
  }
  if (shop) {
    const shopBays = nbF - 1, span = shopBays * bw;
    if (b.poi === 'gun_shop') { sign(W, SIGNS.poi.gun_shop, -hw + span / 2, fh + 0.9, Math.min(span * 0.7, 4.6), 0.24); neon(W, -hw + 0.3, -hw + span - 0.3, fh - 0.3, fh - 0.18, 0.1, C('#ffb347')); }
    else { const e = SIGNS.shop[(R() * SIGNS.shop.length) | 0]; sign(W, e, -hw + span / 2, fh * 0.865, Math.min(span * 0.85, 3.6), 0.22); }
    if (awn < 0.6) for (let i = 0; i < shopBays; i++) { // striped awnings
      const u0 = -hw + i * bw + 0.2, u1 = u0 + bw - 0.4, ya = fh * 0.74, v0 = awnK / 4 + 0.01, v1 = v0 + 0.23;
      W.fac(T.AWNING, WHITE, 0);
      fquad(W, [u0, ya - 0.5, 1.3, u1, ya - 0.5, 1.3, u1, ya, 0.05, u0, ya, 0.05], [0, v0, 3, v0, 3, v1, 0, v1]);
      fquad(W, [u1, ya - 0.5, 1.3, u0, ya - 0.5, 1.3, u0, ya, 0.05, u1, ya, 0.05], [0, v0, 3, v0, 3, v1, 0, v1]);
      fq(W, u0, u1, ya - 0.78, ya - 0.5, 1.3, 0, 3, v0, v0 + 0.08);
    }
    if (blade < 0.3 && fl >= 2) { W.fac(T.WHITE, neonC, -1); fbox(W, hw - 1.2, hw - 1.08, fh + 0.5, fh + 2.0, 0.1, 0.6, 0); }
  }
}

// ---------------------------------------------------------------- hotels
function genHotel(W, b, det) {
  seedR(b.seed);
  const hw = b.w / 2, hd = b.d / 2, H = b.height, fl = Math.max(2, b.floors), fh = H / fl, rgb = pick(PAL.hotel), sg = R(), signI = 4 + ((R() * 3) | 0), neonC = pick(PAL.neon);
  const club = b.poi === 'beach_club';
  if (!det) { ring(W, 0, 0, hw, hd, 0, H, T.HOTEL, fl, 0, rgb, 0.6, 'plaster'); flatTop(W, 0, 0, hw, hd, H, 0, ROOFGREY); return; }
  for (let s = 0; s < 4; s++) { face(s, hw, hd); row(W, 0, fh, bays(F.hl * 2, 3.6), () => T.HOTEL_G, rgb, 'plaster'); }
  ring(W, 0, 0, hw, hd, fh, H, T.HOTEL, fl - 1, 1, rgb, 0.6, 'plaster');
  flatTop(W, 0, 0, hw, hd, H, 1.1, ROOFGREY, 'plaster', rgb, true);
  for (const s of [0, 2]) { // continuous balconies with glass balustrades and privacy fins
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

// ---------------------------------------------------------------- villas
function genVilla(W, b, det) {
  seedR(b.seed);
  const hw = b.w / 2, hd = b.d / 2, H = b.height, fl = Math.max(1, b.floors), fh = H / fl, rgb = pick(PAL.villa), roofRgb = pick(PAL.roof), rh = Math.min(hw, hd) * 0.4;
  const type = b.roof === 'gable' ? 'gable' : 'hip', baron = b.poi === 'baron_villa';
  if (!det) { ring(W, 0, 0, hw, hd, 0, H, T.VILLA_W, fl, 0, rgb, 0.5, 'plaster'); pitched(W, type, hw, hd, H, rh, 0, 'roof', roofRgb, 'plaster', rgb, false); return; }
  for (let s = 0; s < 4; s++) { face(s, hw, hd); const nb = bays(F.hl * 2, 3.6); row(W, 0, fh, nb, (i) => (s === 0 || s === 2 ? T.VILLA_G : T.VILLA_W), rgb, 'plaster'); }
  if (fl > 1) ring(W, 0, 0, hw, hd, fh, H, T.VILLA_W, fl - 1, 1, rgb, 0.5, 'plaster');
  pitched(W, type, hw, hd, H, rh, 0.7, 'roof', roofRgb, 'plaster', rgb, true);
  seedR(b.seed ^ 0x51ed27);
  face(0, hw, hd);
  const pw = baron ? hw : hw * 0.62, ph = baron ? fh * 2 : fh, nc = baron ? 6 : 3;
  W.surf('plaster', rgb); fbox(W, -pw, pw, ph - 0.22, ph, 0, 2.6, 0);
  for (let i = 0; i < nc; i++) { const u = -pw + 0.25 + (i * (pw * 2 - 0.5)) / (nc - 1); fbox(W, u - 0.2, u + 0.2, 0, ph - 0.22, 2.1, 2.5); }
  if (fl > 1) { W.fac(T.GLASSRAIL, WHITE, 0); fq(W, -pw, pw, ph, ph + 1, 2.55, 0, Math.round(pw), 0, 1); }
  W.surf('plaster', shade(rgb, 0.92)); { const x = hw * 0.5, z = -hd * 0.3; W.box(x - 0.45, x + 0.45, H, H + rh * 0.7 + 1.2, z - 0.45, z + 0.45); }
  if (baron) { // corner belvedere
    const x = -hw + 2.5, z = -hd + 2.5;
    ring(W, x, z, 2.5, 2.5, H, H + 4, T.VILLA_W, 1, 9, rgb, 0.8, 'plaster');
    W.surf('roof', roofRgb); const yt = H + 4;
    W.tri(x - 3, yt, z + 3, x + 3, yt, z + 3, x, yt + 2.4, z); W.tri(x + 3, yt, z + 3, x + 3, yt, z - 3, x, yt + 2.4, z);
    W.tri(x + 3, yt, z - 3, x - 3, yt, z - 3, x, yt + 2.4, z); W.tri(x - 3, yt, z - 3, x - 3, yt, z + 3, x, yt + 2.4, z);
  }
}

// ---------------------------------------------------------------- warehouses
function genWarehouse(W, b, det) {
  seedR(b.seed);
  const hw = b.w / 2, hd = b.d / 2, H = b.height, rgb = pick(PAL.metal), rh = hd * 0.24, doors = 1 + ((R() * 3) | 0), stripe = pick(PAL.neon);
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

// ---------------------------------------------------------------- workshops
function genWorkshop(W, b, det) {
  seedR(b.seed);
  const hw = b.w / 2, hd = b.d / 2, H = b.height, rgb = pick(PAL.work), k = R(), kind = k < 0.4 ? 'old' : k < 0.7 ? 'brick' : 'block', rh = hd * 0.28;
  const sg = R(), signI = (R() * SIGNS.work.length) | 0, metal = pick(PAL.metal), gable = b.roof === 'gable';
  if (!det) {
    ring(W, 0, 0, hw, hd, 0, H, T.WS, 1, 0, rgb, 0.4, kind);
    if (gable) pitched(W, 'gable', hw, hd, H, rh, 0, 'metal', metal, kind, rgb, false); else flatTop(W, 0, 0, hw, hd, H, 0, ROOFGREY);
    return;
  }
  const nbF = bays(b.w, 4.5), nd = Math.min(nbF - 1, b.poi ? 3 : 1 + ((R() * 2.4) | 0)) || 1, d0 = (nbF - nd) >> 1;
  for (let s = 0; s < 4; s++) { face(s, hw, hd); row(W, 0, H, bays(F.hl * 2, 4.5), (i) => (s === 0 && i >= d0 && i < d0 + nd ? T.ROLL : T.WS), rgb, kind); }
  if (gable) pitched(W, 'gable', hw, hd, H, rh, 0.4, 'metal', metal, kind, rgb, true);
  else { flatTop(W, 0, 0, hw, hd, H, 0.6, ROOFGREY, kind, rgb, true); seedR(b.seed ^ 0x51ed27); plant(W, hw, hd, H, 1 + ((R() * 2) | 0)); }
  face(0, hw, hd);
  const poiSign = b.poi && SIGNS.poi[b.poi];
  if (poiSign || sg < 0.55) { // fascia above the doors carrying the sign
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
  const hw = b.w / 2, hd = b.d / 2, H = b.height, fl = Math.max(2, b.floors), fh = H / fl, hosp = b.poi === 'hospital', rgb = hosp ? C('#f4f2ee') : STONE;
  const accent = hosp ? C('#ff2a2a') : C('#3a7bff');
  if (!det) { ring(W, 0, 0, hw, hd, 0, H, T.CIV_W, fl, 0, rgb, 0.6, 'stone'); flatTop(W, 0, 0, hw, hd, H, 0, ROOFGREY); return; }
  for (let s = 0; s < 4; s++) { face(s, hw, hd); const nb = bays(F.hl * 2, 4), mid = nb >> 1; row(W, 0, fh, nb, (i) => (s === 0 && Math.abs(i - mid) <= 1 ? T.CIV_D : T.CIV_G), rgb, 'stone'); }
  ring(W, 0, 0, hw, hd, fh, H, T.CIV_W, fl - 1, 1, rgb, 0.6, 'stone');
  flatTop(W, 0, 0, hw, hd, H, 1.2, ROOFGREY, 'stone', rgb, true);
  for (let s = 0; s < 4; s++) { face(s, hw, hd); W.surf('stone', shade(rgb, 0.95)); fbox(W, -F.hl - 0.35, F.hl + 0.35, H - 0.5, H + 0.1, 0, 0.35, 0); }
  seedR(b.seed ^ 0x51ed27);
  face(0, hw, hd);
  const pw = hosp ? 12 : 11, ph = hosp ? fh : fh * 2;
  W.surf('stone', rgb); fbox(W, -pw, pw, ph, ph + 1.1, 0, 5, 0);
  for (let i = 0; i < 6; i++) { const u = -pw + 0.6 + (i * (pw * 2 - 1.2)) / 5; fbox(W, u - 0.45, u + 0.45, 0, ph, 4, 4.9); }
  if (!hosp) { W.surf('stone', rgb); fquad(W, [-pw, ph + 1.1, 5, pw, ph + 1.1, 5, 0, ph + 4, 5, 0, ph + 4, 5]); W.surf('roof', PAL.roof[0]); fquad(W, [-pw, ph + 1.1, 5, 0, ph + 4, 5, 0, ph + 4, 0, -pw, ph + 1.1, 0]); fquad(W, [0, ph + 4, 5, pw, ph + 1.1, 5, pw, ph + 1.1, 0, 0, ph + 4, 0]); }
  sign(W, SIGNS.poi[b.poi] || SIGNS.roof[0], 0, hosp ? H + 5.3 : H + 3.9, hosp ? 16 : 10, -1, true);
  if (hosp) { sign(W, SIGNS.emergency, 0, ph + 0.55, 4, 5.06, true); W.fac(T.DARK, WHITE, 0); }
  { const sx = hosp ? 7.5 : 4.5; W.fac(T.DARK, WHITE, 0); W.box(-sx, -sx + 0.5, H, H + 1.4, hd - 1.3, hd - 0.9); W.box(sx - 0.5, sx, H, H + 1.4, hd - 1.3, hd - 0.9); }
  for (let s = 0; s < 4; s++) { face(s, hw, hd); neon(W, -F.hl, F.hl, H + 0.75, H + 1.0, 0.04, accent); }
  neon(W, -pw, pw, ph + 0.1, ph + 0.3, 5.04, accent);
  plant(W, hw, hd, H, 3);
}

const GEN = { tower: genTower, office: genOffice, apartment: genApartment, oldtown: genOld, shop: genOld, hotel: genHotel, villa: genVilla, warehouse: genWarehouse, workshop: genWorkshop, civic: genCivic };

export function genBuilding(W, b, det) {
  W.place(b.x, b.z, b.yaw, b.seed);
  if (b.roof === 'dome') {
    const hw = b.w / 2, hd = b.d / 2, fl = Math.max(1, b.floors);
    ring(W, 0, 0, hw, hd, 0, b.height, T.CIV_W, fl, 0, STONE, 0.5, 'stone'); dome(W, hw, hd, b.height, C('#9fb0b4'));
    return;
  }
  MID = det === 'mid';
  try { (GEN[b.style] || genOffice)(W, b, !!det); } finally { MID = false; }
}

export function colliderHeight(b) {
  if (b.roof === 'gable' || b.roof === 'hip') return b.height + Math.min(b.w, b.d) * 0.1;
  return b.height + (b.roof === 'dome' ? Math.min(b.w, b.d) * 0.3 : 0.8);
}
