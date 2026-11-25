// Building variety (wave 3 "make the buildings more different"): district palettes, a per-building variety plan picked so
// that neighbours differ, and the extra massing generators that sit on top of buildingGeom.js.
//
// API
//   zonePal(baseArray, zoneKey) → palette array | null      district colour palettes (pastels in Kadıköy / Moda, ochres and
//                                 greys in Fatih, cream and stone in Beyoğlu, white concrete in the newer districts,
//                                 colourful painted timber on the Bosphorus / Üsküdar side); baseArray = PAL.apt / mas /
//                                 wood / office / villa / hotel of buildingGeom.js (other arrays → null = keep the base).
//   zoneGroup(zoneKey) → 'pastel' | 'ochre' | 'cream' | 'white' | 'wood' | ''
//   planVariety(b, ctx, near) → { v, eb } | null    (called by buildings.js buildingContexts, layout order)
//       near = [{ b, ctx, touch }] neighbours already planned (touch = shares a wall / within 1.5 m)
//       v  = { age 0..1 (weathering), mass 'rect' | 'L' | 'split' | 'court' | 'corner' | 'site', cside 1 | 3, round,
//              roof '' | 'flat' | 'ext' | 'mansard' | 'gable' | 'hip', par (parapet m), gf (ground floor: shops, cafe, mixed,
//              glass, garage, hall, resi), rhythm 0..4, bay (bay width m), bal −1..3, clad (plaster, conc, brick, old, block,
//              stone, mosaic, ceramic, glass), setback −1..2 }
//       eb = effective building (copy of b with extra floors: mixed heights within a block) or null
//     Neighbour rules: effective floor count, roof, ground floor, window rhythm and balcony type never repeat between
//     touching neighbours when an alternative exists (palette / facade layout were already neighbour-aware).
//   genVariant(W, b, det, ctx) → parts | undefined      generator for v.mass ≠ 'rect' (undefined = not handled)
//       'L'      large lots: front wing + a rear wing turned to face the notch (apartments, hotels, offices)
//       'split'  narrow 2–3 storey infill (Ottoman timber / masonry by district) next to a taller apartment block
//       'court'  courtyard block of four wings (large office lots)
//       'corner' corner building with a chamfered or rounded street corner (corner entrance, corner balconies, a
//                conical corner roof on rounded Pera blocks)
//       'site'   empty lot under construction: hoarding, concrete skeleton, scaffold netting, a tower crane, site cabin
//     parts (far shells) = collider parts for buildings.js: [{ b, v0, v1 }] sub-building + vertex range, or
//     [{ lbox: [x0, x1, y0, y1, z0, z1] }] boxes in the building's frame.
// No three.js here; geometry goes through the MeshWriter and helpers of buildingGeom.js (GH, same module state).
import { GH, genSub } from './buildingGeom.js';

// ---------------------------------------------------------------- district palettes
const GROUPS = {
  pastel: ['kadikoy', 'moda', 'fenerbahce', 'bostanci', 'bebek', 'ortakoy', 'maltepe', 'yesilkoy', 'bakirkoy', 'kartal'],
  ochre: ['fatih', 'sultanahmet', 'eyup', 'yenikapi', 'zeytinburnu', 'bayrampasa', 'buyukdere'],
  cream: ['beyoglu', 'sisli', 'besiktas', 'kasimpasa', 'haydarpasa', 'tarabya'],
  white: ['levent', 'atasehir', 'umraniye', 'kagithane', 'esenler', 'pendik', 'altunizade', 'dudullu', 'cekmekoy', 'kemerburgaz', 'tuzla'],
  wood: ['uskudar', 'beylerbeyi', 'kandilli', 'sariyer', 'adalar', 'buyukada', 'camlica', 'beykoz', 'anadolukavagi', 'rumelikavagi', 'polonezkoy', 'riva', 'kilyos'],
};
const ZONE_G = {};
for (const g in GROUPS) for (const z of GROUPS[g]) ZONE_G[z] = g;
export const zoneGroup = (zone) => (zone && ZONE_G[zone]) || '';

const HEX = {
  pastel: {
    apt: ['#ecc9c2', '#f2dca6', '#c9dfc9', '#c4d7e6', '#e2d4c8', '#f3d1b0', '#d3e4d8', '#f5e6c6', '#e7b8a6', '#bcd5d8', '#efe0cf', '#d0d4d8', '#f4cdc0', '#cfe2bf', '#e9d79e', '#bdd0e8'],
    mas: ['#f0d6cc', '#efe0b8', '#d4e3d0', '#cfdce8', '#e6dcd0', '#f2dcc0', '#dfe8dc', '#f6ead0', '#ecc8b8', '#cde0e0', '#f1e6d8', '#d8dade'],
    wood: ['#d98c7a', '#e8c46a', '#7fa8c8', '#9cc29a', '#e0a070', '#f1e6cc', '#c4a088', '#a8c4d4', '#e6b8a0', '#88b0a8', '#f0d890', '#a8b0b4'],
  },
  ochre: {
    apt: ['#d7b27a', '#c9a46a', '#b9b2a6', '#a8a39a', '#dac08f', '#c4b9a3', '#bfa57e', '#a29d94', '#d8c7a4', '#c7a978', '#b5aa98', '#cdbb94', '#ad9e87', '#d2b98c', '#bbb5ab', '#c2a173'],
    mas: ['#d9b47c', '#cba86e', '#bdb6aa', '#aea89e', '#ddc494', '#c8bda8', '#c3a982', '#d9caa8', '#cbad7c', '#b8ad9c', '#d0bf98', '#bba98e'],
    wood: ['#a44c3a', '#c8964f', '#8e7a62', '#b5b0a5', '#9a6a48', '#d6b765', '#7e6e5e', '#b06a48', '#a59a88', '#c8a070', '#8a5a40', '#bdb2a0'],
  },
  cream: {
    apt: ['#efe6d2', '#e6d9bd', '#ddd0b6', '#f2ead9', '#d8c9ac', '#e9dcc0', '#cfc2a8', '#e4d6bb', '#f0e3c8', '#d6cbb7', '#e8dfcf', '#dcc7a5', '#c9bba0', '#efe8dc', '#e2d2b0', '#d4c6ae'],
    mas: ['#f0e6d0', '#e8dabc', '#dfd2b8', '#f3ebda', '#dacaab', '#eadcbe', '#d2c4a8', '#e6d8bc', '#f1e4c6', '#d8ccb6', '#e9e0d0', '#ddc8a4'],
  },
  white: {
    apt: ['#f2f1ec', '#eceae4', '#e6e4de', '#f4f2ea', '#dfe0dc', '#e9e6dc', '#d9d9d5', '#f0ede4', '#e3e5e6', '#ebe7df', '#d2d4d2', '#f5f3ef', '#c9c9c4', '#b9bcbd', '#e0dbd0', '#efe9dd'],
    mas: ['#f2f0ea', '#e9e6de', '#e2e1dc', '#f3efe6', '#dcdcd8', '#e8e3d8', '#d6d6d2', '#efebe2', '#e2e4e5', '#ebe6dc', '#d0d2d0', '#f4f1ec'],
    office: ['#f3f2ee', '#e6e6e2', '#dfe2e4', '#ecebe6', '#d4d6d6', '#f6f5f2', '#c9ccce'],
  },
  wood: {
    apt: ['#e8d6b8', '#d9c4a4', '#c7d3c4', '#d4c0a8', '#e6cfc0', '#cbd3d8', '#e2d8c0', '#d8c8b0', '#c4cdb8', '#e9dfcc', '#d2bca0', '#ccd6d0', '#e4c8b4', '#d6d0bc', '#c8beb0', '#ebe0c8'],
    wood: ['#a44c3a', '#d6b765', '#5f8fa8', '#7fa37a', '#c97b4a', '#e8dcbc', '#9a6a5a', '#8a8f86', '#d99a6c', '#6f9a96', '#e3c75a', '#9fb5c9', '#c5574a', '#f0e6d0', '#88a35e', '#b88a5a'],
    villa: ['#f6f0e2', '#f0e2d0', '#e8eef0', '#f4e8c8', '#eef0e6'],
  },
};
let PALZ = null;
function initPal() {
  const P = GH.PAL, C = GH.CM || GH.C;          // CM: moody mute (weathered paint, see buildingGeom.js mute())
  PALZ = new Map([[P.apt, 'apt'], [P.mas, 'mas'], [P.wood, 'wood'], [P.office, 'office'], [P.villa, 'villa'], [P.hotel, 'hotel']]);
  for (const g in HEX) for (const k in HEX[g]) HEX[g][k] = HEX[g][k].map(C);
}
export function zonePal(a, zone) {
  if (!zone) return null;
  if (!PALZ) initPal();
  const kind = PALZ.get(a), g = ZONE_G[zone];
  if (!kind || !g) return null;
  return HEX[g][kind] || null;
}

// ---------------------------------------------------------------- variety plan
function rng(seed) {
  let s = (seed ^ 0x2f6b1d93) >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
/** Weighted pick [[value, weight] …] avoiding the values in `used` when an alternative with weight exists. */
function wpick(r, list, used) {
  let tot = 0;
  for (const [v, w] of list) if (!used || !used.has(v)) tot += w;
  if (tot <= 0) { tot = 0; for (const [, w] of list) tot += w; used = null; }
  let x = r() * tot;
  for (const [v, w] of list) { if (used && used.has(v)) continue; if ((x -= w) <= 0) return v; }
  return list[list.length - 1][0];
}
const AGE = { pastel: [0.25, 0.55], ochre: [0.5, 0.5], cream: [0.4, 0.5], white: [0.0, 0.3], wood: [0.45, 0.5], '': [0.2, 0.6] };
const ROOFS = {
  pastel: [['flat', 3], ['ext', 2], ['hip', 2], ['gable', 1.5], ['mansard', 1]],
  ochre: [['flat', 3], ['ext', 2.5], ['hip', 2.5], ['gable', 1], ['mansard', 0.5]],
  cream: [['flat', 2], ['mansard', 2.5], ['hip', 1.5], ['ext', 1], ['gable', 0.5]],
  white: [['flat', 5], ['ext', 1], ['hip', 0.6], ['mansard', 0.3]],
  wood: [['hip', 3], ['gable', 2.5], ['flat', 1.5], ['ext', 1]],
  '': [['flat', 3], ['ext', 1.5], ['hip', 1.5], ['gable', 1], ['mansard', 0.7]],
};
const MAS_ROOFS = {
  cream: [['mansard', 3], ['flat', 2], ['hip', 2]], pastel: [['hip', 2.5], ['mansard', 1.5], ['flat', 1.5], ['gable', 1]],
  ochre: [['hip', 3], ['gable', 1.5], ['flat', 1.5]], '': [['hip', 2.5], ['mansard', 1.2], ['flat', 1.5], ['gable', 1]],
};
const CLADS = {
  pastel: [['plaster', 4], ['mosaic', 2], ['brick', 1], ['ceramic', 0.6], ['conc', 0.6]],
  ochre: [['old', 3], ['plaster', 3], ['stone', 1.5], ['block', 1], ['mosaic', 1]],
  cream: [['plaster', 3], ['stone', 2], ['old', 1.5], ['brick', 1], ['mosaic', 0.8]],
  white: [['conc', 3], ['ceramic', 2.5], ['plaster', 1.5], ['glass', 1.2], ['stone', 0.6]],
  wood: [['plaster', 4], ['old', 2], ['mosaic', 1], ['brick', 1]],
  '': [['plaster', 3], ['conc', 1.5], ['mosaic', 1.2], ['brick', 1], ['ceramic', 1], ['old', 1]],
};
const GF_CENTRE = [['shops', 3], ['cafe', 2], ['mixed', 1.5], ['glass', 1.2], ['hall', 0.8], ['garage', 0.6], ['resi', 0.8]];
const GF_RESI = [['resi', 3], ['mixed', 1.5], ['garage', 1.2], ['shops', 1], ['cafe', 0.6], ['hall', 0.4]];
const ADD_FLOORS = { apartment: [0, 1, 2, 3], shop: [0, 1, 2], oldtown: [0, 1], office: [0, 1, 2, 3], hotel: [0, 1, 2] };

/** Per-building variety plan (see header). */
export function planVariety(b, ctx, near) {
  if (!b || b.roof === 'dome') return null;
  const r = rng(((b.seed >>> 0) * 2654435761) ^ (b.id | 0)), zg = zoneGroup(ctx.zone), st = b.style, poi = !!b.poi;
  const [a0, a1] = AGE[zg] || AGE[''];
  const v = { age: st === 'tower' ? r() * 0.15 : Math.min(1, a0 + r() * a1), mass: 'rect', cside: 1, round: false, roof: '', par: 0, gf: '', rhythm: 0, bay: 0, bal: -1, clad: '', setback: -1 };
  if (poi || st === 'tower' || st === 'civic') return { v, eb: null };
  const touch = near.filter((n) => n.touch), used = (f) => { const s = new Set(); for (const n of touch) { const x = f(n); if (x !== undefined && x !== null && x !== '') s.add(x); } return s; };
  // mixed heights: extra floors so that touching neighbours never share an eaves line
  let eb = null;
  const adds = ADD_FLOORS[st];
  if (adds && b.floors >= 2) {
    const usedF = used((n) => (n.ctx.eb || n.b).floors), i0 = (r() * adds.length) | 0;
    let add = adds[i0];
    for (let k = 0; k < adds.length; k++) { const a = adds[(i0 + k) % adds.length]; if (!usedF.has(b.floors + a)) { add = a; break; } }
    if (add > 0) eb = Object.assign({}, b, { floors: b.floors + add, height: b.height + add * (b.height / Math.max(1, b.floors)) });
  }
  const fl = eb ? eb.floors : b.floors, free1 = !((ctx.adj >> 1) & 1), free3 = !((ctx.adj >> 3) & 1), corner = free1 || free3;
  const fv = (k) => used((n) => n.ctx.v && n.ctx.v[k]);
  if (st === 'apartment') {
    const x = r();
    if (x < 0.022 && fl >= 4) v.mass = 'site';
    else if (b.w >= 24 && b.d >= 20 && x < 0.12) v.mass = 'L';
    else if (b.w >= 22 && x < 0.3) v.mass = 'split';
    else if (corner && x < 0.6) { v.mass = 'corner'; v.cside = free1 && (!free3 || r() < 0.5) ? 1 : 3; v.round = r() < 0.4; }
    v.roof = wpick(r, b.roof === 'hip' ? [['hip', 3], ['mansard', 1], ['gable', 1], ['flat', 1]] : ROOFS[zg] || ROOFS[''], fv('roof'));
    v.par = 0.3 + r() * 1.2;
    v.gf = wpick(r, b.district === 'merkez' || b.district === 'eski_carsi' ? GF_CENTRE : GF_RESI, fv('gf'));
    v.rhythm = wpick(r, [[0, 3], [1, 1], [2, 1], [3, 1], [4, 1]], fv('rhythm'));
    v.bay = 3.0 + r() * 1.1;
    v.bal = wpick(r, [[-1, 2], [0, 1], [1, 1.2], [2, 1], [3, 0.8]], fv('bal'));
    v.clad = wpick(r, CLADS[zg] || CLADS[''], fv('clad'));
    v.setback = (v.roof === 'flat' || v.roof === 'ext') && fl >= 5 && r() < 0.4 ? (r() < 0.35 ? 2 : 1) : 0;
  } else if (st === 'shop' || st === 'oldtown') {
    const x = r();
    if (st === 'oldtown' && x < 0.012 && fl >= 3) v.mass = 'site';
    else if (corner && fl >= 3 && (zg === 'cream' || zg === 'pastel' || zg === '') && x < 0.4) { v.mass = 'corner'; v.cside = free1 && (!free3 || r() < 0.5) ? 1 : 3; v.round = r() < 0.6; }
    v.roof = wpick(r, MAS_ROOFS[zg] || MAS_ROOFS[''], fv('roof'));
    if (zg === 'wood' || zg === 'ochre') v.roof = b.roof === 'gable' ? (r() < 0.7 ? 'gable' : 'hip') : r() < 0.7 ? 'hip' : 'gable';
    v.par = 0.6 + r() * 0.6;
    v.gf = st === 'shop' ? 'shops' : wpick(r, GF_RESI, fv('gf'));
  } else if (st === 'office') {
    const x = r();
    if (b.w >= 30 && b.d >= 26 && x < 0.4) v.mass = 'court';
    else if (b.w >= 28 && b.d >= 20 && x < 0.55) v.mass = 'L';
  } else if (st === 'hotel') {
    if (b.w >= 28 && b.d >= 18 && r() < 0.2) v.mass = 'L';
  } else if (st === 'villa') {
    v.roof = b.roof === 'gable' ? (r() < 0.8 ? 'gable' : 'hip') : r() < 0.8 ? 'hip' : 'gable';
  }
  return { v, eb };
}

// ---------------------------------------------------------------- composite massing
const subV = (v, o) => Object.assign({}, v, { mass: 'rect' }, o);
/** Sub-building at lot-local (lx, lz), quarter turns q; faces map to lot directions (s + q) % 4. */
function sub(b, k, lx, lz, q, w, d, floors, style, extra) {
  const c = Math.cos(b.yaw || 0), s = Math.sin(b.yaw || 0), fh = b.height / Math.max(1, b.floors);
  return Object.assign({
    id: b.id, x: b.x + lx * c + lz * s, z: b.z - lx * s + lz * c, yaw: (b.yaw || 0) + q * Math.PI / 2, w, d, floors, height: floors * fh,
    style, roof: b.roof, district: b.district, seed: (Math.imul((b.seed >>> 0) ^ (k * 0x9e3779b1), 0x85ebca6b) >>> 0), poi: null, q,
  }, extra);
}
/** Adjacency bits of a sub-building: touch = lot directions where it meets a sibling, edge = lot directions on the lot boundary. */
function subAdj(q, lotAdj, touch, edge) {
  let a = 0;
  for (let s = 0; s < 4; s++) { const D = (s + q) % 4; if (touch.includes(D) || (edge.includes(D) && ((lotAdj >> D) & 1))) a |= 1 << s; }
  return a;
}
function subCtx(ctx, k, adj, v) { return { zone: ctx.zone, adj, water: -1, pal: ctx.pal >= 0 ? (ctx.pal + 5 * k + 3) % 16 : -1, lay: ctx.lay >= 0 ? (ctx.lay + k) % 4 : -1, v }; }

function planComposite(b, ctx) {
  const v = ctx.v, r = rng((b.seed >>> 0) ^ 0x5bd1e995), hw = b.w / 2, hd = b.d / 2, out = [];
  if (v.mass === 'L') {
    const dA = Math.max(9, Math.min(b.d - 7, b.d * (0.5 + r() * 0.12))), dB = b.d - dA, wB = Math.max(9, Math.min(b.w - 9, b.w * (0.38 + r() * 0.1)));
    const sgn = (ctx.adj >> 1) & 1 ? 1 : (ctx.adj >> 3) & 1 ? -1 : r() < 0.5 ? 1 : -1, q = sgn > 0 ? 3 : 1;
    const fB = Math.max(2, b.floors + (r() < 0.5 ? 0 : 1));
    out.push({ b: sub(b, 1, 0, hd - dA / 2, 0, b.w, dA, b.floors, b.style), ctx: subCtx(ctx, 0, subAdj(0, ctx.adj, [], [0, 1, 3]), subV(v, {})) });
    out.push({ b: sub(b, 2, sgn * (hw - wB / 2), -hd + dB / 2, q, dB, wB, fB, b.style), ctx: subCtx(ctx, 1, subAdj(q, ctx.adj, [0], [2, sgn > 0 ? 1 : 3]), subV(v, { gf: 'resi', setback: 0, roof: v.roof === 'mansard' ? 'flat' : v.roof })) });
  } else if (v.mass === 'split') {
    const wi = Math.min(b.w - 13, 6.5 + r() * 3), wm = b.w - wi, sgn = r() < 0.5 ? 1 : -1, di = Math.min(b.d, 9 + r() * 5);
    const fi = 2 + (r() < 0.45 ? 1 : 0), fm = b.floors + 1 + (r() < 0.5 ? 1 : 0), iD = sgn > 0 ? 1 : 3, mD = sgn > 0 ? 3 : 1;
    const infill = sub(b, 1, sgn * (hw - wi / 2), hd - di / 2, 0, wi, di, fi, 'oldtown', { roof: r() < 0.5 ? 'gable' : 'hip', height: fi * 3.2 });
    out.push({ b: infill, ctx: subCtx(ctx, 1, subAdj(0, ctx.adj, [mD], di < b.d - 0.5 ? [iD] : [iD, 2]), subV(v, { age: Math.min(1, v.age + 0.3), roof: r() < 0.3 ? 'flat' : infill.roof, gf: 'resi' })) });
    out.push({ b: sub(b, 2, -sgn * (hw - wm / 2), 0, 0, wm, b.d, fm, b.style), ctx: subCtx(ctx, 0, subAdj(0, ctx.adj, [iD], [mD, 2]), subV(v, {})) });
  } else if (v.mass === 'court') {
    const dF = 7.5 + r() * 2, dK = 7.5 + r() * 2, wS = 7.5 + r() * 2, mid = b.d - dF - dK, fF = b.floors, fK = Math.max(3, b.floors + ((r() * 4) | 0) - 1), fS = Math.max(3, Math.min(fF, fK) - (r() < 0.5 ? 1 : 0));
    out.push({ b: sub(b, 1, 0, hd - dF / 2, 0, b.w, dF, fF, b.style), ctx: subCtx(ctx, 0, subAdj(0, ctx.adj, [], [0, 1, 3]), subV(v, {})) });
    out.push({ b: sub(b, 2, 0, -hd + dK / 2, 2, b.w, dK, fK, b.style), ctx: subCtx(ctx, 1, subAdj(2, ctx.adj, [], [2, 1, 3]), subV(v, {})) });
    out.push({ b: sub(b, 3, hw - wS / 2, hd - dF - mid / 2, 1, mid, wS, fS, b.style), ctx: subCtx(ctx, 2, subAdj(1, ctx.adj, [0, 2], [1]), subV(v, {})) });
    out.push({ b: sub(b, 4, -hw + wS / 2, hd - dF - mid / 2, 3, mid, wS, fS, b.style), ctx: subCtx(ctx, 3, subAdj(3, ctx.adj, [0, 2], [3]), subV(v, {})) });
  }
  return out;
}

export function genVariant(W, b, det, ctx) {
  const v = ctx.v;
  if (v.mass === 'site') return genSite(W, b, det);
  if (v.mass === 'corner') { genCorner(W, b, det, v); return null; }
  if (v.mass === 'court') return genCourt(W, b, det);
  if (v.mass !== 'L' && v.mass !== 'split') return undefined;
  if (!ctx.subs) ctx.subs = planComposite(b, ctx);
  if (!ctx.subs.length) return undefined;
  const parts = [];
  for (const p of ctx.subs) { const v0 = W.nv; genSub(W, p.b, det, p.ctx); parts.push({ b: p.b, v0, v1: W.nv }); }
  W.place(b.x, b.z, b.yaw, b.seed, v.age);
  return parts;
}

// ---------------------------------------------------------------- corner buildings (chamfered / rounded corner)
const _pts = [];
/** Current face frame = edge A → B (A on the viewer's left, seen from outside). */
function edge(ax, az, bx, bz, s) {
  const F = GH.F, dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz) || 1;
  F.s = s; F.tx = dx / l; F.tz = dz / l; F.nx = -F.tz; F.nz = F.tx; F.hl = l / 2; F.px = (ax + bx) / 2; F.pz = (az + bz) / 2;
  return F;
}
/** Footprint polygon (wall order: front, +X, back, −X) with the corner on side cside cut (chamfer) or rounded. → kinds per edge. */
function cornerPoly(hw, hd, c, cside, round, segs) {
  const P = _pts; P.length = 0;
  const k = [];
  P.push([-hw, hd]); k.push('f');
  if (round) { for (let i = 0; i <= segs; i++) { const a = (i / segs) * Math.PI / 2; P.push([hw - c + c * Math.sin(a), hd - c + c * Math.cos(a)]); k.push(i < segs ? 'c' : 's'); } }
  else { P.push([hw - c, hd]); k.push('c'); P.push([hw, hd - c]); k.push('s'); }
  P.push([hw, -hd]); k.push('b'); P.push([-hw, -hd]); k.push('o');
  // edge i runs P[i] → P[i+1]; kinds: f front, c corner, s side (+X), b back, o other side (−X)
  // mirrored (corner on −X): x → −x flips the winding, reversing the list restores it; new edge j = old edge n − 2 − j
  if (cside === 3) { const n = P.length, kk = k.slice(); for (const p of P) p[0] = -p[0]; P.reverse(); for (let j = 0; j < n; j++) k[j] = kk[(n - 2 - j + n) % n]; }
  return k;
}
function genCorner(W, b, det, v) {
  const { R, seedR, T, PAL, palPick, jitter, shade, lighten, fq, columns, balcony, panel, shopSign, awning, roofClutter, cafeTables, WHITE, ROOFGREY, LIGHTM, bays, adj } = GH;
  seedR(b.seed ^ 0x3c0e7);
  const hw = b.w / 2, hd = b.d / 2, H = b.height, fl = Math.max(2, b.floors), mas = b.style !== 'apartment';
  const c = Math.min(hw, hd) * (v.round ? 0.42 : 0.3) + 1, round = v.round && det, segs = 3;   // far shells: a plain chamfer
  const kinds = cornerPoly(hw, hd, c, v.cside, round, segs), P = _pts.slice(), n = P.length;
  const rgb = jitter(palPick(mas ? PAL.mas : PAL.apt)), kind = v.clad === 'conc' || v.clad === 'brick' || v.clad === 'old' ? v.clad : mas ? 'old' : 'plaster';
  const gh = mas ? H / fl : Math.min(4.4, (H / fl) * 1.25), fh = (H - gh) / (fl - 1), lit = 0.5, upT = mas ? T.MAS_W : T.APT_W, flat = GH.pick(PAL.flat);
  const sideS = v.cside === 1 ? 1 : 3, otherS = 4 - sideS, blind = (kd) => (kd === 'b' && adj(2)) || (kd === 'o' && adj(otherS)) || (kd === 's' && adj(sideS));
  // walls, edge by edge
  for (let i = 0; i < n; i++) {
    const a = P[i], q = P[(i + 1) % n], kd = kinds[i], F = edge(a[0], a[1], q[0], q[1], i), len = F.hl * 2, bl = blind(kd);
    const nb = Math.max(1, bays(len, mas ? 3.6 : 3.4)), shopEdge = kd === 'f' || kd === 'c' || (kd === 's' && !bl);
    if (!det) { W.fac(bl ? T.FIRE : upT, rgb, lit, kind); fq(W, -F.hl, F.hl, 0, H, 0, i * 40, i * 40 + nb, 0, fl); continue; }
    // ground floor
    if (bl) { W.fac(T.FIRE, rgb, 0, kind); fq(W, -F.hl, F.hl, 0, H, 0, i * 40, i * 40 + nb, 0, fl); continue; }
    const g = kd === 'c' ? (mas ? T.MAS_G : T.APT_E) : shopEdge ? (mas ? T.MAS_G : T.SHOP) : T.APT_R;
    W.fac(g, mas ? rgb : shade(rgb, 0.88), undefined, mas ? 'stone' : kind); fq(W, -F.hl, F.hl, 0, gh, 0, i * 40, i * 40 + nb, 0, 1);
    // upper floors: corner edges get wide living-room windows, the rest an alternating rhythm
    if (kd === 'c' || mas) { W.fac(kd === 'c' && !mas ? T.APT_L : upT, rgb, lit, kind); fq(W, -F.hl, F.hl, gh, H, 0, i * 40, i * 40 + nb, 1, fl); }
    else { const cols = []; for (let j = 0; j < nb; j++) cols.push(kd === 'b' ? (j & 1 ? T.APT_S : T.APT_D) : (j % 3 === 1 ? T.APT_L : T.APT_W)); columns(W, cols, -F.hl, F.hl, gh, H, 1, fl - 1, 0, rgb, kind, 0, lit); }
    if (GH.MID) continue;
    // string course, shop signs, awnings, café tables on the front
    W.surf(kind, shade(rgb, 1.08)); fq(W, -F.hl, F.hl, gh - 0.05, gh + 0.2, 0.1);
    if (shopEdge && kd !== 'c' && !mas) for (let j = 0; j < nb; j++) { const u = -F.hl + (j + 0.5) * (len / nb); panel(W, shopSign(), u, gh * 0.865, Math.min((len / nb) * 0.86, 3), 0.05); if (R() < 0.35) awning(W, u - len / nb * 0.42, u + len / nb * 0.42, gh * 0.74, (R() * 4) | 0); }
    if (shopEdge && mas && kd !== 'c') for (let j = 0; j < nb; j++) if (R() < 0.6) panel(W, shopSign(), -F.hl + (j + 0.5) * (len / nb), gh * 0.92, Math.min((len / nb) * 0.7, 2.6), 0.04);
    if (kd === 'f' && v.gf === 'cafe') cafeTables(W, -F.hl + 0.8, F.hl - 0.8, 0.3);
    // corner balconies (chamfer) / cornice
    if (kd === 'c' && !round && len > 2.4) for (let f = 1; f < fl; f++) balcony(W, -F.hl + 0.2, F.hl - 0.2, gh + (f - 1) * fh, mas ? 0.8 : 1.1, shade(rgb, 1.02), kind, f, 0);
    if (mas) { W.fac(T.CORNICE, rgb, 0, kind); fq(W, -F.hl - 0.3, F.hl + 0.3, H - 0.2, H + 0.6, 0.45, 0, bays(len, 2), 0, 1); }
  }
  // roof: fan over the polygon, parapet, clutter; a conical corner roof (külah) on rounded corners
  W.surf('conc', ROOFGREY);
  let cx = 0, cz = 0; for (const p of P) { cx += p[0]; cz += p[1]; } cx /= n; cz /= n;
  for (let i = 0; i < n; i++) { const a = P[i], q = P[(i + 1) % n]; W.tri(cx, H, cz, a[0], H, a[1], q[0], H, q[1]); }
  if (!det) return;
  const par = mas ? 0.9 : v.par || 0.9;
  W.surf(kind, shade(rgb, 1.04));
  for (let i = 0; i < n; i++) { const a = P[i], q = P[(i + 1) % n], F = edge(a[0], a[1], q[0], q[1], i); fq(W, -F.hl, F.hl, H, H + par, 0); if (!GH.MID) fq(W, F.hl, -F.hl, H, H + par, -0.25); }
  if (round) {
    const sx = v.cside === 1 ? 1 : -1, ox = sx * (hw - c), oz = hd - c, r0 = c * 0.8, yt = H + par, ap = yt + c * 0.95, k = 8;
    W.surf('metal', GH.C('#9aa3a8'));
    for (let i = 0; i < k; i++) { const a0 = (i / k) * 6.2832, a1 = ((i + 1) / k) * 6.2832; W.tri(ox + Math.sin(a0) * r0, yt, oz + Math.cos(a0) * r0, ox + Math.sin(a1) * r0, yt, oz + Math.cos(a1) * r0, ox, ap, oz); }
  }
  seedR(b.seed ^ 0x51ed27);
  if (!GH.MID) { W.surf(kind, shade(rgb, 0.95)); W.box(-1.6, 1.6, H, H + 2.6, -hd + 0.6, -hd + 4.2); }
  roofClutter(W, hw * 0.7, hd * 0.6, H, rgb, kind, 1 + ((R() * 2) | 0), 1 + ((R() * 2) | 0), 1 + ((R() * 2) | 0), 0);
}

// ---------------------------------------------------------------- courtyard block (large office lots)
/** Four office wings round an open courtyard, written as one shell: outer + inner facades, a ring roof with parapets. */
function genCourt(W, b, det) {
  const { R, seedR, T, PAL, palPick, jitter, shade, pick, ring, face, F, fq, fbox, neon, bays, ROOFGREY, LIGHTM } = GH;
  seedR(b.seed ^ 0xc0c0);
  const hw = b.w / 2, hd = b.d / 2, H = b.height, fl = Math.max(2, b.floors), fh = H / fl, dw = 8 + R() * 1.5, ihw = hw - dw, ihd = hd - dw;
  const rgb = jitter(palPick(PAL.office)), up = [T.OFF_BAND, T.OFF_GRID, T.CW_C][(R() * 3) | 0], kind = ['plaster', 'conc', 'block'][(R() * 3) | 0];
  const tint = up === T.CW_C ? palPick(PAL.glass) : rgb, neonC = pick(PAL.led);
  if (det) { ring(W, 0, 0, hw, hd, 0, fh, T.OFF_G, 1, 0, rgb, undefined, kind); ring(W, 0, 0, hw, hd, fh, H, up, fl - 1, 1, tint, 0.4, kind); }
  else ring(W, 0, 0, hw, hd, 0, H, up, fl, 0, tint, 0.4, kind);
  // courtyard facades (facing in)
  for (let s = 0; s < 4; s++) {
    face(s, ihw, ihd); const nb = bays(F.hl * 2, 3.6);
    if (det) { W.fac(T.OFF_G, rgb, undefined, kind); fq(W, F.hl, -F.hl, 0, fh, 0, s * 40 + 20, s * 40 + 20 + nb, 0, 1); }
    W.fac(up, tint, 0.4, kind); fq(W, F.hl, -F.hl, det ? fh : 0, H, 0, s * 40 + 20, s * 40 + 20 + bays(F.hl * 2, up.bw), det ? 1 : 0, fl);
  }
  // ring roof
  W.surf('conc', ROOFGREY);
  W.top(-hw, hw, ihd, hd, H); W.top(-hw, hw, -hd, -ihd, H); W.top(ihw, hw, -ihd, ihd, H); W.top(-hw, -ihw, -ihd, ihd, H);
  if (!det) return courtParts(hw, hd, ihw, ihd, H);
  W.surf(kind, shade(rgb, 1.04));
  for (let s = 0; s < 4; s++) { face(s, hw, hd); fq(W, -F.hl, F.hl, H, H + 1, 0); face(s, ihw, ihd); fq(W, F.hl, -F.hl, H, H + 1, 0); }
  if (!GH.MID) {
    face(0, hw, hd);
    W.fac(T.DARK, LIGHTM, 0); fbox(W, -3.2, 3.2, fh - 0.5, fh - 0.2, 0, 2.4, 0); neon(W, -3.2, 3.2, fh - 0.45, fh - 0.25, 2.42, neonC);
    W.fac(T.MECH, LIGHTM, 0);
    for (let i = 0; i < 2 + ((R() * 2) | 0); i++) { const x = (R() * 2 - 1) * (hw - 3), z = R() < 0.5 ? (hd + ihd) / 2 : -(hd + ihd) / 2, w = 1.6 + R() * 2; W.box(x - w / 2, x + w / 2, H, H + 1.2 + R(), z - 1.4, z + 1.4); }
    // a few trees' worth of courtyard: a planted bed
    W.surf('conc', C2('#7d8f5a')); W.top(-ihw + 1.5, ihw - 1.5, -ihd + 1.5, ihd - 1.5, 0.25);
  }
  return courtParts(hw, hd, ihw, ihd, H);
}
const C2 = (h) => GH.C(h);
function courtParts(hw, hd, ihw, ihd, H) {
  return [{ lbox: [-hw, hw, 0, H, ihd, hd] }, { lbox: [-hw, hw, 0, H, -hd, -ihd] }, { lbox: [ihw, hw, 0, H, -ihd, ihd] }, { lbox: [-hw, -ihw, 0, H, -ihd, ihd] }];
}

// ---------------------------------------------------------------- construction sites
function genSite(W, b, det) {
  const { R, seedR, T, face, F, fq, bays, shade, C, WHITE, RED } = GH;
  seedR(b.seed ^ 0x517e);
  const hw = b.w / 2, hd = b.d / 2, ins = 1.4, nb = Math.max(2, Math.round(b.floors * (0.35 + R() * 0.55))), fh = 3.05, Hs = nb * fh, fence = 2.4;
  const Hc = Math.max(b.height, Hs) + 14 + R() * 8, sgn = R() < 0.5 ? 1 : -1, mx = sgn * (hw - ins - 1.6), mz = -hd + ins + 1.6;
  const jl = Math.min(48, b.w + 14), net = R() < 0.5 ? 0 : 1, slab = C('#b9b5ac');
  // hoarding round the lot (printed boards outside, raw sheet inside)
  for (let s = 0; s < 4; s++) {
    face(s, hw, hd); W.fac(T.HOARD, WHITE, 0, null); fq(W, -F.hl, F.hl, 0, fence, 0, s * 3 + (s & 1), s * 3 + (s & 1) + bays(F.hl * 2, 6), 0, 1);
    if (det && !GH.MID) { W.surf('metal', C('#8d9194')); fq(W, F.hl, -F.hl, 0, fence, -0.06); }
  }
  // concrete skeleton
  const x0 = -hw + ins, x1 = hw - ins, z0 = -hd + ins, z1 = hd - ins;
  if (!det) {
    for (let s = 0; s < 4; s++) { face(s, x1, z1); W.fac(T.SKEL, WHITE, 0, null); fq(W, -F.hl, F.hl, 0, Hs, 0, s * 40, s * 40 + bays(F.hl * 2, 4), 0, nb); }
    W.surf('conc', slab); W.top(x0, x1, z0, z1, Hs);
  } else {
    W.fac(T.DARK, WHITE, 0); W.box(x0 + 1.2, x1 - 1.2, 0, Hs - 0.3, z0 + 1.2, z1 - 1.2, 3);
    W.surf('conc', slab);
    for (let f = 1; f <= nb; f++) W.box(x0, x1, f * fh - 0.28, f * fh, z0, z1, 0);
    const cols = [[x0, z0], [x1, z0], [x1, z1], [x0, z1], [0, z0], [0, z1], [x0, 0], [x1, 0]];
    W.surf('conc', shade(slab, 0.92));
    for (const [x, z] of cols) { const cx = Math.max(x0 + 0.25, Math.min(x1 - 0.25, x)), cz = Math.max(z0 + 0.25, Math.min(z1 - 0.25, z)); W.box(cx - 0.22, cx + 0.22, 0, Hs + (R() < 0.5 ? 1.1 : 0), cz - 0.22, cz + 0.22, 3); }
    W.box(-1.4, 1.4, 0, Hs + fh, z0 + 1.6, z0 + 4.2, 1);                               // lift / stair core, one floor ahead
    // scaffold netting on the front (and a side) above the hoarding
    face(0, x1, z1); W.fac(T.NET, WHITE, 0, null);
    const u0 = -F.hl * (0.3 + R() * 0.7), nv = Math.max(1, nb - 1);
    fq(W, u0, F.hl, fence, Hs + 1, 0.7, net, net + bays(F.hl - u0, 3), 0, nv);
    if (R() < 0.6) { face(sgn > 0 ? 3 : 1, x1, z1); fq(W, -F.hl, F.hl * 0.2, fence, Hs + 1, 0.7, net, net + bays(F.hl * 1.2, 3), 0, nv); }
    // site cabin at the gate
    if (!GH.MID) { W.fac(T.WS, C('#e8e4da'), 0.3, null); W.box(-hw + 2, -hw + 8, 0, 2.7, hd - ins - 2.6, hd - ins - 0.2, 1); }
  }
  // tower crane: lattice mast, jib + counter-jib, counterweight, cab, hook, aviation light
  W.fac(T.LATTICE, WHITE, 0, null); W.box(mx - 0.8, mx + 0.8, 0, Hc, mz - 0.8, mz + 0.8, 3);
  const jx0 = sgn > 0 ? mx - jl : mx - 10, jx1 = sgn > 0 ? mx + 10 : mx + jl;
  W.box(jx0, jx1, Hc, Hc + 1.3, mz - 0.6, mz + 0.6, det ? 0 : 1);
  if (det && !GH.MID) {
    W.box(mx - 0.4, mx + 0.4, Hc + 1.3, Hc + 6, mz - 0.4, mz + 0.4, 1);
    W.surf('conc', C('#9d9a92')); const cw = sgn > 0 ? mx + 6 : mx - 9; W.box(cw, cw + 3, Hc - 2.2, Hc, mz - 1.2, mz + 1.2, 0);
    W.fac(T.WS, C('#f2efe6'), 0.4, null); W.box(mx + 0.8 * sgn - (sgn > 0 ? 0 : 2.2), mx + 0.8 * sgn + (sgn > 0 ? 2.2 : 0), Hc - 2.6, Hc - 0.1, mz - 1.1, mz + 1.1, 0);
    const hx = mx - sgn * jl * (0.45 + R() * 0.3), hy = Hs + 3 + R() * 6;
    W.fac(T.DARK, WHITE, 0); W.box(hx - 0.04, hx + 0.04, hy, Hc, mz - 0.04, mz + 0.04, 3); W.box(hx - 0.35, hx + 0.35, hy - 0.6, hy, mz - 0.3, mz + 0.3, 0);
    W.fac(T.WHITE, RED, -2); const tx = sgn > 0 ? jx0 : jx1; W.box(tx - 0.3, tx + 0.3, Hc + 1.3, Hc + 1.8, mz - 0.3, mz + 0.3, 1); W.box(mx - 0.3, mx + 0.3, Hc + 6, Hc + 6.5, mz - 0.3, mz + 0.3, 1);
  }
  return [{ lbox: [-hw, hw, 0, fence, -hd, hd] }, { lbox: [x0, x1, 0, Hs, z0, z1] }, { lbox: [mx - 0.8, mx + 0.8, 0, Hc, mz - 0.8, mz + 0.8] }];
}
