// Deterministic prop placement derived from the city layout. Pure data (no three.js): placeProps(data, opts) →
//   { items: { kind: [{ x, y, z, yaw, sx, sy, sz, tint?, uv?, lit?, ok?, oi?, node?, edge? }] }, counts }
// kind names match KINDS in props.js. `ok` / `oi` link a dependent instance (lamp glow, light pool) to its owner
// (kind, index): it disappears while the owner is knocked over. Rules: kerb furniture sits on the sidewalk strip next
// to the kerb (never on the carriageway, never inside a junction box), back-of-pavement items hug the building line,
// free-standing greenery keeps clear of road corridors, buildings, landmarks and paths.
// opts = { density (game.quality.propDensity), vegetation (game.quality.vegetation), seed }
// Wave 3: the big woods areas (Belgrad Ormanı, Polonezköy, Emirgan …) are DENSE walkable forests (denseForest(): trunk
// spacing ≥ 3.1 m, stands, clearings, undergrowth, trails kept clear; sparse trees inside the off-road park away from its
// track / stream), picnic sets in the forest clearings, tyre walls along the off-road track, barrels at the trailhead.
// The tree kinds are the existing ones (plane stands in for oak / beech).
import { RNG, valueNoise2 } from '../core/rng.js';
import { distSqToSeg, pointInRect } from './layoutGeom.js';
import { inlandX, coastX, euroX, euroInlandX, BEACH_WIDTH, BEACH_Z0, BEACH_Z1, ISLAND, offshore } from './layoutCoast.js';
import { PROMENADES } from './layoutCity.js';
import { LAMP_HEAD_Y, TALL_LAMP } from './propGeo.js';

const TAU = Math.PI * 2;
const PARASOL_TINTS = [0xd9412f, 0x2d6fb8, 0xf2c230, 0xf5f2ea, 0x2f9a78, 0xe8793a];
const LEAF_TINTS = [0xffffff, 0xe6f0d8, 0xf4f0cc, 0xd8e8d0, 0xeef6e0];
export const ROAD_LAMP_SCALE = 1.6;

/** Shore-walk lattice (the sahil pass of placeProps): bit i set when lattice point i has offshore() in [−16, −5]. */
export function sahilMask(B) {
  const out = new Uint8Array(sahilBytes(B));
  let li = -1;
  for (let z = B.minZ + 20; z < B.maxZ - 20; z += 9) for (let x = B.minX + 20; x < B.maxX - 20; x += 9) {
    li++;
    const u = offshore(x, z);
    if (!(u < -16 || u > -5)) out[li >> 3] |= 1 << (li & 7);
  }
  return out;
}
function sahilBytes(B) {
  let n = 0;
  for (let z = B.minZ + 20; z < B.maxZ - 20; z += 9) for (let x = B.minX + 20; x < B.maxX - 20; x += 9) n++;
  return Math.ceil(n / 8);
}

export function placeProps(data, opts = {}) {
  const { layout, nav } = data;
  const density = opts.density ?? 1, vegDensity = opts.vegetation ?? 1;
  const root = new RNG((opts.seed ?? layout.seed) ^ 0x51ab3d);
  const items = {};
  const { nodes, edges, buildings, areas, landmarks, decks } = layout;

  // ---- queries
  const CELL = 40, bgrid = new Map();
  for (const b of buildings) {
    const r = Math.hypot(b.w, b.d) * 0.5 + 3;
    for (let cx = Math.floor((b.x - r) / CELL); cx <= Math.floor((b.x + r) / CELL); cx++) for (let cz = Math.floor((b.z - r) / CELL); cz <= Math.floor((b.z + r) / CELL); cz++) {
      const k = cx * 4096 + cz; let l = bgrid.get(k); if (!l) bgrid.set(k, l = []); l.push(b);
    }
  }
  const inBuilding = (x, z, grow = 0.6) => {
    const l = bgrid.get(Math.floor(x / CELL) * 4096 + Math.floor(z / CELL));
    if (l) for (const b of l) if (pointInRect(x, z, b, grow)) return true;
    return false;
  };
  // landmarks by 64 m cell (bounds grown by LMPAD): the same tests on the few landmarks near (x, z) (exact for pad ≤ LMPAD)
  const LMC = 64, LMPAD = 8, lmGrid = new Map();
  for (const l of landmarks) {
    const hx = (l.w ? l.w / 2 : l.radius) + LMPAD, hz = (l.w ? l.d / 2 : l.radius) + LMPAD;
    if (!(hx >= 0 && hz >= 0 && hx + hz < 1e5)) { lmGrid.clear(); lmGrid.set('all', true); break; }
    for (let cx = Math.floor((l.x - hx) / LMC); cx <= Math.floor((l.x + hx) / LMC); cx++) for (let cz = Math.floor((l.z - hz) / LMC); cz <= Math.floor((l.z + hz) / LMC); cz++) {
      const k = cx * 4096 + cz; let li = lmGrid.get(k); if (!li) lmGrid.set(k, li = []); li.push(l);
    }
  }
  const lmAll = lmGrid.has('all');
  const nearLandmark = (x, z, pad = 1.5) => {
    const list = lmAll || pad > LMPAD || !(x === x && z === z) ? landmarks : lmGrid.get(Math.floor(x / LMC) * 4096 + Math.floor(z / LMC));
    if (!list) return false;
    for (const l of list) {
      if (l.w) { if (Math.abs(x - l.x) < l.w / 2 + pad && Math.abs(z - l.z) < l.d / 2 + pad) return true; }
      else if ((x - l.x) * (x - l.x) + (z - l.z) * (z - l.z) < (l.radius + pad) * (l.radius + pad)) return true;
    }
    return false;
  };
  const paths = layout.walk.edges.filter((e) => e.kind === 'path' || e.kind === 'promenade');
  const nearPath = (x, z, d) => { for (const p of paths) if (distSqToSeg(x, z, p.ax, p.az, p.bx, p.bz) < d * d) return true; return false; };
  const inArea = (a, x, z, grow = 0) => (a.shape === 'rect' ? pointInRect(x, z, a, grow) : a.shape === 'circle' ? (x - a.x) * (x - a.x) + (z - a.z) * (z - a.z) < (a.radius + grow) * (a.radius + grow) : false);
  const reserved = areas.filter((a) => a.reserved);
  const RC = 64, rgrid = new Map();                   // reserved areas by 64 m cell (the vacant-lot fill adds ~1000)
  for (const a of reserved) {
    const r = (a.shape === 'rect' ? Math.hypot(a.w, a.d) / 2 : a.radius || 0) + 2;
    for (let cx = Math.floor((a.x - r) / RC); cx <= Math.floor((a.x + r) / RC); cx++) for (let cz = Math.floor((a.z - r) / RC); cz <= Math.floor((a.z + r) / RC); cz++) {
      const k = cx * 4096 + cz; let l = rgrid.get(k); if (!l) rgrid.set(k, l = []); l.push(a);
    }
  }
  const inReserved = (x, z) => { const l = rgrid.get(Math.floor(x / RC) * 4096 + Math.floor(z / RC)); if (l) for (const a of l) if (inArea(a, x, z, 1)) return true; return false; };
  const roadClear = (x, z, pad) => { const r = nav.nearestRoad(x, z, 40); return !r || r.dist > r.edge.width * 0.5 + r.edge.sidewalk + pad; };
  const dry = (x, z) => !layout.isWater(x, z) && layout.heightAt(x, z) > -0.08;
  // visible surface height (raised sidewalks +0.15) when terrain provides it
  const gy = (x, z) => (typeof layout.surfaceY === 'function' ? layout.surfaceY(x, z) : layout.heightAt(x, z));
  const offRoad = (x, z) => dry(x, z) && !layout.isRoad(x, z);

  // ---- Belgrad Ormanı (wave 3): dense forests, walking trails, clearings, the off-road park (layoutForest.js)
  const FOREST_DENSITY = { woods_belgrad: 1, woods_belgrad_2: 1, woods_belgrad_3: 1, woods_belgrad_4: 1, woods_polonezkoy: 0.7, woods_emirgan: 0.75, woods_maslak: 0.6,
    woods_kemerburgaz: 0.5, woods_alemdag: 0.5, woods_beykoz: 0.5, woods_beykoz_2: 0.5, woods_kandilli: 0.55, woods_camlica: 0.55 };
  const MIN_GAP = 3.1, TC = 3.2, trunks = new Map();
  const relief = layout.relief || null, forest = layout.forest || { trails: [], clearings: [] };
  const th = layout.offroad ? layout.offroad.trailhead : null, signs = layout.offroad ? layout.offroad.signs : [];
  const smooth01 = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
  const trailSegs = [], TG = 64, tgrid = new Map();
  for (const pts of forest.trails) for (let i = 0; i + 1 < pts.length; i++) trailSegs.push([pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]]);
  trailSegs.forEach((sg, i) => {
    for (let cx = Math.floor((Math.min(sg[0], sg[2]) - 4) / TG); cx <= Math.floor((Math.max(sg[0], sg[2]) + 4) / TG); cx++) for (let cz = Math.floor((Math.min(sg[1], sg[3]) - 4) / TG); cz <= Math.floor((Math.max(sg[1], sg[3]) + 4) / TG); cz++) {
      const k = cx * 4096 + cz; let l = tgrid.get(k); if (!l) tgrid.set(k, l = []); l.push(i);
    }
  });
  const nearTrail = (x, z, d) => { const l = tgrid.get(Math.floor(x / TG) * 4096 + Math.floor(z / TG)); if (l) for (const i of l) { const sg = trailSegs[i]; if (distSqToSeg(x, z, sg[0], sg[1], sg[2], sg[3]) < d * d) return true; } return false; };
  const inClearing = (x, z) => { for (const c of forest.clearings) if ((x - c.x) * (x - c.x) + (z - c.z) * (z - c.z) < c.r * c.r) return true; return false; };

  // ---- emit
  function put(kind, x, z, yaw = 0, s = 1, extra) {
    const list = items[kind] || (items[kind] = []);
    const it = { x, y: gy(x, z), z, yaw, sx: s, sy: s, sz: s };
    if (extra) Object.assign(it, extra);
    list.push(it);
    return list.length - 1;
  }
  const local = (x, z, yaw, lx, lz) => [x + lx * Math.cos(yaw) + lz * Math.sin(yaw), z - lx * Math.sin(yaw) + lz * Math.cos(yaw)];
  function lamp(x, z, yaw, old) {
    const kind = old ? 'lampOld' : 'lamp', s = old ? 1 : ROAD_LAMP_SCALE;
    const i = put(kind, x, z, yaw, s);
    put('glow', x, z, yaw, 1, { y: items[kind][i].y + LAMP_HEAD_Y * s, sx: 0.25 * s, sy: 0.36 * s, sz: 0.25 * s, ok: kind, oi: i });
    put('pool', x, z, 0, old ? 9 : 13, { y: items[kind][i].y + 0.05, ok: kind, oi: i });
  }
  function lampTall(x, z, yaw) {
    const i = put('lampTall', x, z, yaw), y = items.lampTall[i].y;
    for (const s of [-1, 1]) { const [gx, gz] = local(x, z, yaw, s * (TALL_LAMP.arm + 0.2), 0); put('glow', gx, gz, yaw, 1, { y: y + TALL_LAMP.height - 0.2, sx: 0.7, sy: 0.05, sz: 0.26, ok: 'lampTall', oi: i }); }
    put('pool', x, z, 0, 30, { y: y + 0.05, ok: 'lampTall', oi: i });
  }
  function tree(kind, x, z, rng, s = 1, shadow = true) {
    const sc = s * rng.range(0.82, 1.22);
    if (rng.next() >= vegDensity) return false;
    put(kind, x, z, rng.range(0, TAU), sc, { sy: sc * rng.range(0.92, 1.12), tint: rng.pick(LEAF_TINTS) });
    if (shadow) put('shadow', x + 0.4, z + 0.3, 0, (kind === 'cypress' ? 2.6 : kind === 'palm' ? 5 : kind === 'shrub' ? 2 : kind === 'olive' ? 5 : 7.5) * sc, { y: gy(x, z) + 0.04 });
    return true;
  }
  const keep = (rng, p = 1) => rng.next() < p * density;
  function cafeSet(x, z, yaw, rng) {
    put('table', x, z, yaw);
    put('parasol', x, z, yaw, rng.range(0.95, 1.1), { tint: rng.pick(PARASOL_TINTS) });
    const n = rng.int(2, 3), a0 = rng.range(0, TAU);
    for (let i = 0; i < n; i++) { const a = a0 + (i * TAU) / n; put('chair', x + Math.sin(a) * 0.78, z + Math.cos(a) * 0.78, a + Math.PI); }
  }
  function pot(x, z, rng) { const s = rng.range(2.2, 3); put('pot', x, z, rng.range(0, TAU), s); put('shrub', x, z, rng.range(0, TAU), 0.36 * s / 2.6, { y: gy(x, z) + 0.2 * s, tint: rng.pick(LEAF_TINTS) }); }
  function clutter(x, z, rng, set) {
    const kind = rng.pick(set);
    if (kind === 'tyre') { const n = rng.int(1, 4), yaw = rng.range(0, TAU); for (let i = 0; i < n; i++) put('tyre', x + rng.range(-0.03, 0.03), z + rng.range(-0.03, 0.03), yaw + i, 1.25, { y: gy(x, z) + i * 0.21 }); }
    else if (kind === 'crate') { put('crate', x, z, rng.range(0, TAU), 1.5); if (rng.chance(0.4)) put('pcrate', x, z, rng.range(0, TAU), 1.3, { y: gy(x, z) + 0.69 }); }
    else if (kind === 'pcrate') { const n = rng.int(1, 3), yaw = rng.range(0, TAU); for (let i = 0; i < n; i++) put('pcrate', x, z, yaw, 1.3, { y: gy(x, z) + i * 0.325 }); }
    else put(kind, x, z, rng.range(0, TAU), kind === 'bag' ? rng.range(0.9, 1.3) : 1);
  }

  // =============================================================================================== roads
  const TREE_BY_DISTRICT = { merkez: ['plane'], eski_carsi: ['plane', 'olive'], kordon: ['palm'], yamaclar: ['pine', 'cypress', 'plane'], sanayi: ['pine'], liman: ['pine'] };
  const roundabout = areas.find((a) => a.id === 'roundabout');
  const maxRankAt = (n, except) => { let r = 0; for (const id of n.edges) if (id !== except) r = Math.max(r, edges[id].rank); return r; };

  for (const e of edges) {
    const rng = root.fork(e.id + 11);
    const na = nodes[e.a], nb = nodes[e.b];
    const s0 = na.radius + 3.5, s1 = e.length - nb.radius - 3.5, span = s1 - s0;
    const rx = -e.dirZ, rz = e.dirX, hw = e.width * 0.5;
    const nSlots = Math.max(1, Math.ceil(e.length / 2));
    const occ = [new Uint8Array(nSlots), new Uint8Array(nSlots)];
    const P = (d, side, off) => [e.ax + e.dirX * d + rx * side * off, e.az + e.dirZ * d + rz * side * off];
    const free = (side, d, half, mark = true) => {
      if (d - half < s0 || d + half > s1) return false;
      const o = occ[side > 0 ? 0 : 1], a = Math.max(0, Math.floor((d - half) / 2)), b = Math.min(nSlots - 1, Math.floor((d + half) / 2));
      for (let i = a; i <= b; i++) if (o[i]) return false;
      if (mark) for (let i = a; i <= b; i++) o[i] = 1;
      return true;
    };
    const faceRoad = (side) => Math.atan2(-rx * side, -rz * side);
    const sides = [];
    for (const side of [1, -1]) {
      if (e.ring && roundabout) { const [x, z] = P(e.length / 2, side, hw + 1); if (Math.hypot(x - roundabout.x, z - roundabout.z) < roundabout.radius + 4) continue; }
      sides.push(side);
    }
    const kerb = hw + (e.sidewalk > 0 ? 0.45 : 1.1), back = hw + e.sidewalk - 0.38, hasWalk = e.sidewalk > 0;
    const ok = (x, z) => offRoad(x, z) && !nearLandmark(x, z, 0.5) && (hasWalk || !inBuilding(x, z, 1));
    const okBack = (x, z) => offRoad(x, z) && !nearLandmark(x, z, 0.5) && !inBuilding(x, z, 0.15);

    // traffic lights at signalled ends (one pole per arriving carriageway)
    for (const [n, ux, uz, dirSign] of [[na, e.dirX, e.dirZ, -1], [nb, -e.dirX, -e.dirZ, 1]]) {
      if (!n.signal || nav.laneCount(e, dirSign) === 0 || e.length < n.radius + 6) continue;
      const d = n.radius + 1.3, off = hw + (hasWalk ? 0.6 : 1.0);
      const x = n.x + ux * d + uz * off, z = n.z + uz * d - ux * off;
      if (!dry(x, z)) continue;
      put('tlPole', x, z, Math.atan2(ux, uz), 1, { node: n.id, edge: e.id });
    }
    if (span < 6) continue;

    // signs for each travel direction
    for (const side of sides) {
      if (e.oneWay && side < 0) {
        if (e.kind === 'alley' && !e.ring) { const [x, z] = P(s1 - 1, -1, kerb); if (ok(x, z) && free(-1, s1 - 1, 1)) put('sign', x, z, Math.atan2(e.dirX, e.dirZ), 1, { uv: 'noentry' }); }
        continue;
      }
      const arrive = side > 0 ? nb : na, dEnd = side > 0 ? s1 - 1.2 : s0 + 1.2, dStart = side > 0 ? s0 + 5 : s1 - 5;
      const yaw = Math.atan2(-e.dirX * side, -e.dirZ * side);
      let endSign = null;
      if (arrive.kind === 'roundabout' && !e.ring) endSign = 'roundabout';
      else if (arrive.kind === 'junction' && !arrive.signal && !e.ring) { const other = maxRankAt(arrive, e.id); if (other > e.rank) endSign = other - e.rank >= 2 || e.kind === 'alley' ? 'stop' : 'yield'; }
      else if (arrive.kind === 'end' && arrive.end === 'culdesac' && span > 40) endSign = null;
      if (endSign) { const [x, z] = P(dEnd, side, kerb); if (ok(x, z) && free(side, dEnd, 1)) put('sign', x, z, yaw, 1, { uv: endSign }); }
      let startSign = null;
      const depart = side > 0 ? na : nb, r = rng.next();
      if (e.ring) startSign = null;
      else if (e.oneWay) startSign = 'oneway';
      else if ((side > 0 ? nb : na).end === 'culdesac') startSign = 'deadend';
      else if (e.kind === 'expressway') startSign = e.length > 80 ? 's90' : null;
      else if (e.kind === 'avenue' || e.kind === 'boulevard') startSign = r < 0.4 ? 's50' : r < 0.55 ? 'crossing' : r < 0.65 ? 'noparking' : null;
      else if (e.kind === 'street') startSign = r < 0.22 ? (e.district === 'eski_carsi' ? 's30' : 's50') : r < 0.45 && e.parking !== 'none' ? 'parking' : null;
      else if (e.kind === 'bridge') startSign = 's30';
      else if (e.kind === 'service') startSign = r < 0.3 ? 's30' : null;
      if (startSign && depart.kind !== 'bend' && span > 24) { const [x, z] = P(dStart, side, kerb); if (ok(x, z) && free(side, dStart, 1)) put('sign', x, z, yaw, 1, { uv: startSign }); }
    }

    // lamps
    const kind = e.kind;
    if (kind === 'expressway') {
      if (e.median >= 1.2) for (let d = s0 + 10; d < s1 - 4; d += 46) { const [x, z] = P(d, 1, 0); if (dry(x, z)) lampTall(x, z, e.yaw); }
    } else if (!e.ring || sides.length) {
      const L = kind === 'avenue' ? 30 : kind === 'boulevard' ? 26 : kind === 'street' ? 34 : kind === 'alley' ? 24 : kind === 'bridge' ? 22 : 44;
      const both = kind === 'avenue' || kind === 'boulevard' || kind === 'bridge';
      const old = kind === 'alley' || kind === 'bridge' || (kind === 'street' && e.district === 'eski_carsi');
      const off = kind === 'bridge' ? back : kerb;
      const n = Math.max(1, Math.round(span / L)), step = span / n;
      for (let i = 0; i < n; i++) {
        const d = s0 + step * (i + 0.5);
        for (const side of sides) {
          if (!both && sides.length > 1 && (kind === 'street' ? (i % 2 ? 1 : -1) : 1) !== side) continue;
          const dd = both && side < 0 && kind !== 'bridge' ? d + step * 0.5 : d;
          const [x, z] = P(dd, side, off);
          if (ok(x, z) && free(side, dd, 1)) lamp(x, z, faceRoad(side), old);
        }
      }
    }
    if (kind === 'expressway' || kind === 'bridge' || e.ring) continue;

    // bus stops on avenues
    if (kind === 'avenue' && span > 70 && rng.chance(0.45)) {
      for (const side of sides) {
        const d = side > 0 ? s1 - 16 : s0 + 16;
        const [x, z] = P(d, side, back - 0.45);
        if (!okBack(x, z) || !free(side, d, 3.5)) continue;
        const yaw = faceRoad(side);
        put('busStop', x, z, yaw);
        const [px, pz] = P(d + side * 2.6, side, kerb); put('sign', px, pz, Math.atan2(-e.dirX * side, -e.dirZ * side), 1, { uv: 'bus' });
        const [ax, az] = local(x, z, yaw, 1.72, -0.05); put('poster', ax, az, yaw + Math.PI / 2, 0.88, { uv: rng.pick(['poster_dondurma', 'poster_taksi', 'poster_bank', 'poster_cay']), lit: 1 });
      }
    }
    // boulevard median palms
    if (kind === 'boulevard' && e.median >= 3) for (let d = s0 + 4; d < s1 - 2; d += 13) { const [x, z] = P(d, 1, 0); if (dry(x, z)) tree('palm', x, z, rng, 1.05); }
    // street trees
    const species = TREE_BY_DISTRICT[e.district] || ['plane'];
    const treeP = kind === 'avenue' ? 0.9 : kind === 'boulevard' ? 0.9 : kind === 'street' ? (e.district === 'sanayi' || e.district === 'liman' ? 0.12 : e.district === 'yamaclar' ? 0.7 : 0.45) : 0;
    if (treeP > 0 && e.sidewalk >= 2.4) {
      const T = kind === 'street' ? 17 : 15, sp = rng.pick(species);
      for (const side of sides) for (let d = s0 + 6 + (side > 0 ? 0 : T / 2); d < s1 - 3; d += T) {
        if (!rng.chance(treeP)) continue;
        const [x, z] = P(d, side, hw + 0.75);
        if (ok(x, z) && free(side, d, 1.6)) tree(sp, x, z, rng, kind === 'street' ? 0.85 : 1);
      }
    }
    // loose furniture
    const dense = kind === 'avenue' || kind === 'boulevard';
    for (const side of sides) {
      const nTry = Math.floor(span / (dense ? 26 : 38));
      for (let i = 0; i < nTry; i++) {
        const d = rng.range(s0 + 3, s1 - 3), r = rng.next(), k2 = keep(rng);
        if (!k2) continue;
        const [x, z] = P(d, side, kerb), [bx, bz] = P(d, side, back), fr = faceRoad(side);
        if (kind === 'alley') {
          if (!okBack(bx, bz) || !free(side, d, 1)) continue;
          if (r < 0.55) pot(bx, bz, rng); else if (r < 0.75) clutter(bx, bz, rng, ['bag', 'pcrate', 'wbarrel']); else put('bollard', x, z, 0);
        } else if (kind === 'service') {
          if (!okBack(bx, bz) || !free(side, d, 1.5)) continue;
          clutter(bx, bz, rng, ['barrelA', 'barrelB', 'crate', 'tyre', 'pcrate', 'bag', 'ubox']);
        } else if (r < 0.22) {
          if (e.sidewalk >= 2.4 && okBack(bx, bz) && free(side, d, 2)) { put('bench', bx, bz, fr, 1.45); if (rng.chance(0.6)) { const [qx, qz] = P(d + 1.9, side, back); if (okBack(qx, qz)) put('bin', qx, qz, fr); } }
        } else if (r < 0.4) { if (ok(x, z) && free(side, d, 1)) put('bin', x, z, fr); }
        else if (r < 0.55) { if (ok(x, z) && free(side, d, 1)) put('hydrant', x, z, fr + Math.PI / 2); }
        else if (r < 0.68) { if (okBack(bx, bz) && free(side, d, 1)) put('ubox', bx, bz, fr); }
        else if (r < 0.76 && dense) { if (ok(x, z) && free(side, d, 1.5)) put('poster', x, z, e.yaw, 1, { uv: rng.pick(['poster_dondurma', 'poster_taksi', 'poster_bank', 'poster_cay']), lit: 1 }); }
        else if (r < 0.86) { if (okBack(bx, bz) && free(side, d, 1)) { if (e.district === 'sanayi' || e.district === 'liman') clutter(bx, bz, rng, ['barrelA', 'tyre', 'crate', 'bag']); else if (e.district === 'eski_carsi' || e.district === 'kordon') pot(bx, bz, rng); else clutter(bx, bz, rng, ['bag', 'pcrate']); } }
        else if (dense && e.sidewalk >= 3) { if (okBack(bx, bz) && free(side, d, 1.5)) put('planter', bx, bz, fr); }
      }
    }
  }

  // closed road ends: barriers + cones (tunnel / barrier), bollards at pier heads
  for (const n of nodes) {
    if (n.kind !== 'end' || !n.edges.length) continue;
    const e = edges[n.edges[0]], inward = e.a === n.id ? 1 : -1, vx = e.dirX * inward, vz = e.dirZ * inward, rng = root.fork(9000 + n.id);
    const yaw = Math.atan2(vx, vz), rx = -vz, rz = vx;
    if (n.end === 'tunnel' || n.end === 'barrier') {
      const cnt = Math.ceil((e.width + 2) / 2.1);
      for (let i = 0; i < cnt; i++) { const o = (i - (cnt - 1) / 2) * 2.1; put('barrier', n.x + vx * 3 + rx * o, n.z + vz * 3 + rz * o, yaw + rng.range(-0.05, 0.05)); }
      for (let i = 0; i < cnt; i++) { const o = (i - (cnt - 1) / 2) * 2.1 + 1; put('cone', n.x + vx * (6.5 + (i % 2) * 1.6) + rx * o, n.z + vz * (6.5 + (i % 2) * 1.6) + rz * o, rng.range(0, TAU)); }
    } else if (n.end === 'pier') {
      for (let o = -e.width / 2; o <= e.width / 2 + 0.01; o += 1.6) { const x = n.x - vx * 1.5 + rx * o, z = n.z - vz * 1.5 + rz * o; if (dry(x, z)) put('bollard', x, z, 0); }
    } else if (n.end === 'culdesac') {
      for (let i = 0; i < 3; i++) { const o = (i - 1) * 2.2; const x = n.x - vx * (n.radius + 0.8) + rx * o, z = n.z - vz * (n.radius + 0.8) + rz * o; if (offRoad(x, z) && !inBuilding(x, z, 0.5) && !nearLandmark(x, z)) put('bollard', x, z, 0); }
    }
  }

  // =============================================================================================== shore
  // Both shores of the Boğaz: every promenade run of layoutCity.PROMENADES ([side, z0, z1, width], 'an' = Anatolian
  // waterline coastX, 'eu' = European waterline euroX; width = promenade depth inland of the waterline) gets a seaside
  // line (lamps, palms, benches facing the water) and café terraces / planters on its boulevard side; the Moda beach
  // gets parasols. Everything is checked dry (never over the sea) and on the promenade's own sidewalk surface.
  {
    const rng = root.fork(501);
    const onDeck = (x, z) => { for (const d of decks) if (pointInRect(x, z, d, 3.5)) return true; return false; };
    const okProm = (x, z) => dry(x, z) && layout.surfaceAt(x, z) === 'sidewalk' && !onDeck(x, z) && !inBuilding(x, z, 1) && !nearLandmark(x, z);
    for (const [side, z0, z1, width] of PROMENADES) {
      const an = side === 'an', W = an ? coastX : euroX, X = an ? inlandX : euroInlandX;
      const kerbIn = width;
      // unit normal pointing at the sea (Anatolia: −x, Europe: +x) and the tangent along +z
      const frame = (z) => { const sl = (W(z + 1) - W(z - 1)) * 0.5, l = Math.hypot(1, sl); return an ? { nx: -1 / l, nz: sl / l, tx: sl / l, tz: 1 / l } : { nx: 1 / l, nz: -sl / l, tx: sl / l, tz: 1 / l }; };
      let k = 0;
      for (let z = z0 + 3; z < z1 - 3; z += 6.5, k++) {
        const f = frame(z), sea = Math.atan2(f.nx, f.nz);
        const at = (dist, along = 0) => [X(z, dist) + f.tx * along, z + f.tz * along];
        const beach = an && z > BEACH_Z0 - 10 && z < BEACH_Z1 + 10;
        const line = beach ? BEACH_WIDTH + 2.8 : an ? Math.min(BEACH_WIDTH + 1.3, kerbIn - 8) : 3.2;   // Moda: the paving starts behind the sand
        const [x, zz] = at(line);
        if (okProm(x, zz) && !nearPath(x, zz, 1.2)) {
          if (k % 4 === 0) lamp(x, zz, sea, true);
          else if (k % 2 === 0) tree('palm', x, zz, rng, 1);
          else if (keep(rng, 0.5)) { const [bx, bz] = at(line + 0.2); put('bench', bx, bz, sea, 1.45); if (rng.chance(0.4)) { const [cx, cz] = at(line + 0.2, 1.8); if (okProm(cx, cz)) put('bin', cx, cz, sea); } }
        }
        // café terraces on the boulevard side of the promenade
        const cl = valueNoise2(z / 38, an ? 3.3 : 8.1, 77);
        if (cl > 0.56) {
          const [cx, cz] = at(kerbIn - 2.1);
          if (okProm(cx, cz) && !nearPath(cx, cz, 5.5) && keep(rng, 0.75)) cafeSet(cx, cz, sea, rng);
        } else if (k % 3 === 1) {
          const [cx, cz] = at(kerbIn - 1.1);
          if (okProm(cx, cz) && !nearPath(cx, cz, 4) && keep(rng, 0.7)) { if (rng.chance(0.6)) put('planter', cx, cz, sea); else pot(cx, cz, rng); }
        }
        if (!beach) continue;
        // Moda beach: parasol + sunbed groups, a few palms on the sand
        for (const dist of [18.5, 24]) {
          const m = valueNoise2(z / 30, dist, 5);
          const [sx, sz] = at(dist, rng.range(-1, 1));
          if (m > 0.5 && dry(sx, sz) && layout.surfaceAt(sx, sz) === 'sand' && !onDeck(sx, sz) && keep(rng, 0.8)) put('beachSet', sx, sz, sea + rng.range(-0.15, 0.15), 1, { tint: PARASOL_TINTS[(Math.floor(valueNoise2(z / 45, 1.5, 9) * 12) + (rng.chance(0.25) ? 1 : 0)) % PARASOL_TINTS.length] });
        }
        if (k % 5 === 2) { const [sx, sz] = at(27.5, rng.range(-2, 2)); if (dry(sx, sz) && layout.surfaceAt(sx, sz) === 'sand' && !onDeck(sx, sz)) tree('palm', sx, sz, rng, 0.9); }
      }
    }
    // Kız Kulesi islet: a paved rock with the tower — a ring of old lamps and a few benches, no trees
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * TAU + 0.31, r = ISLAND.rx - 5.5, x = ISLAND.x + Math.cos(a) * r, z = ISLAND.z + Math.sin(a) * r;
      if (!dry(x, z) || nearLandmark(x, z, 1) || onDeck(x, z) || !roadClear(x, z, 1)) continue;
      const face = Math.atan2(Math.cos(a), Math.sin(a));            // facing out to the water
      if (i % 2 === 0) lamp(x, z, face, true); else put('bench', x, z, face, 1.45);
    }
  }

  // =============================================================================================== areas
  areas.forEach((a, ai) => {
    const rng = root.fork(700 + ai);
    if (a.fill) { fillProps(a, rng); return; }
    const lm = landmarks.find((l) => !l.w && inArea(a, l.x, l.z));
    if (a.type === 'woods' && FOREST_DENSITY[a.id]) { denseForest(a, rng, FOREST_DENSITY[a.id]); return; }
    if (a.type === 'woods') {
      // scenery forest (Belgrad Ormanı, Emirgan / Kandilli / Çamlıca korusu, the Adalar): sparse jittered grid of
      // pines, planes and cypresses, value-noise clearings, no paths or furniture (cheap on phones)
      // (the big forests of the square map — over 0.3 km² — get a wider grid: mobile instance budget)
      const sp = ['pine', 'pine', 'plane', 'cypress', 'pine', 'olive'], step = a.shape === 'rect' && a.w * a.d > 3e5 ? 25 : 18;
      const hw = a.shape === 'circle' ? a.radius : a.w / 2, hd = a.shape === 'circle' ? a.radius : a.d / 2;
      for (let lx = -hw + 5; lx < hw - 4; lx += step) for (let lz = -hd + 5; lz < hd - 4; lz += step) {
        const [x, z] = a.shape === 'circle' ? [a.x + lx + rng.range(-5, 5), a.z + lz + rng.range(-5, 5)] : local(a.x, a.z, a.yaw, lx + rng.range(-5, 5), lz + rng.range(-5, 5));
        if (!inArea(a, x, z) || valueNoise2(x / 70, z / 70, 31) < 0.32 || rng.chance(0.25)) continue;
        if (!offRoad(x, z) || !roadClear(x, z, 3) || inBuilding(x, z, 3) || nearLandmark(x, z, 3) || layout.surfaceAt(x, z) !== 'grass') continue;
        tree(rng.pick(sp), x, z, rng, rng.range(0.9, 1.25));
      }
      return;
    }
    if (a.type === 'park' && a.shape === 'rect') {
      const sp = a.id === 'park_palmiye' ? ['palm', 'palm', 'plane'] : a.id === 'park_zeytinlik' ? ['olive', 'olive', 'cypress'] : ['pine', 'plane', 'plane', 'cypress'];
      for (let lx = -a.w / 2 + 4; lx < a.w / 2 - 3; lx += 8.5) for (let lz = -a.d / 2 + 4; lz < a.d / 2 - 3; lz += 8.5) {
        const [x, z] = local(a.x, a.z, a.yaw, lx + rng.range(-2.6, 2.6), lz + rng.range(-2.6, 2.6));
        if (rng.chance(0.3) || nearPath(x, z, 2.8) || !offRoad(x, z) || nearLandmark(x, z, 2)) continue;
        tree(rng.pick(sp), x, z, rng, 1);
      }
      const per = [[a.w, a.d, 0], [a.d, a.w, Math.PI / 2]];
      for (const [len, depth, rot] of per) for (const sgn of [-1, 1]) for (let t = -len / 2 + 1.2; t < len / 2 - 1; t += 2.3) {
        const lx = rot ? sgn * (depth / 2 - 1) : t, lz = rot ? t : sgn * (depth / 2 - 1);
        const [x, z] = local(a.x, a.z, a.yaw, lx, lz);
        if (!nearPath(x, z, 3) && offRoad(x, z) && rng.chance(0.85)) tree('shrub', x, z, rng, 1);
      }
    } else if (a.type === 'park' && a.shape === 'circle') {
      for (let i = 0; i < 8; i++) { const an = (i / 8) * TAU + 0.2; tree('palm', a.x + Math.cos(an) * (a.radius - 5), a.z + Math.sin(an) * (a.radius - 5), rng, 1); }
      for (let i = 0; i < 26; i++) { const an = (i / 26) * TAU; tree('shrub', a.x + Math.cos(an) * (a.radius - 1.8), a.z + Math.sin(an) * (a.radius - 1.8), rng, 0.9); }
    } else if (a.type === 'plaza' && a.shape === 'rect') {
      const cx = lm ? lm.x : a.x, cz = lm ? lm.z : a.z, r0 = (lm ? lm.radius : 3) + 4.5;
      for (let i = 0; i < 8; i++) {
        const an = (i / 8) * TAU + Math.PI / 8, x = cx + Math.sin(an) * r0, z = cz + Math.cos(an) * r0;
        if (i % 2 === 0) put('seat', x, z, an + Math.PI); else put('planter', x, z, an);
        const lx = cx + Math.sin(an) * (r0 + 5.5), lz = cz + Math.cos(an) * (r0 + 5.5);
        if (i % 2 && inArea(a, lx, lz, -1.5)) lamp(lx, lz, an + Math.PI, true);
      }
      for (const [len, depth, rot] of [[a.w, a.d, 0], [a.d, a.w, Math.PI / 2]]) for (const sgn of [-1, 1]) {
        for (let t = -len / 2 + 1; t <= len / 2 - 1; t += 2.6) {
          const [x, z] = local(a.x, a.z, a.yaw, rot ? sgn * (depth / 2 - 0.5) : t, rot ? t : sgn * (depth / 2 - 0.5));
          const [ox, oz] = local(a.x, a.z, a.yaw, rot ? sgn * (depth / 2 + 3) : t, rot ? t : sgn * (depth / 2 + 3));
          if (layout.isRoad(ox, oz) && offRoad(x, z) && !nearPath(x, z, 2.2)) put('bollard', x, z, 0);
        }
        if (a.w > 60) for (let t = -len / 2 + 7; t <= len / 2 - 7; t += 11) {
          const [x, z] = local(a.x, a.z, a.yaw, rot ? sgn * (depth / 2 - 5) : t, rot ? t : sgn * (depth / 2 - 5));
          if (offRoad(x, z) && !nearPath(x, z, 2.5) && !nearLandmark(x, z, 4)) tree('plane', x, z, rng, 0.95);
        }
      }
      // corner café
      for (const [sx, sz] of [[-1, -1], [1, 1], [1, -1], [-1, 1]].slice(0, a.w > 60 ? 4 : 2)) for (let i = 0; i < 4; i++) {
        const [x, z] = local(a.x, a.z, a.yaw, sx * (a.w / 2 - 6 - (i % 2) * 3.4), sz * (a.d / 2 - 6 - Math.floor(i / 2) * 3.4));
        if (offRoad(x, z) && !nearPath(x, z, 2.5) && !nearLandmark(x, z, 3) && keep(rng, 0.9)) cafeSet(x, z, rng.range(0, TAU), rng);
      }
      if (a.id === 'plaza_saat') for (let i = 0; i < 3; i++) { const [x, z] = local(a.x, a.z, 0, -a.w / 2 + 2 + i * 0.9, a.d / 2 - 1.5 - (i % 2) * 0.7); if (offRoad(x, z)) put('wbarrel', x, z, rng.range(0, TAU)); }
    } else if (a.type === 'plaza' && a.shape === 'circle') {
      const toCity = Math.atan2(-a.x, -a.z);
      for (let i = -2; i <= 2; i++) { const an = toCity + i * 0.42; put('bench', a.x + Math.sin(an) * (a.radius - 2.2), a.z + Math.cos(an) * (a.radius - 2.2), an, 1.45); }
      for (const i of [-1, 1]) { const an = toCity + i * 1.4; lamp(a.x + Math.sin(an) * (a.radius - 1.5), a.z + Math.cos(an) * (a.radius - 1.5), an + Math.PI, true); }
      put('bin', a.x + Math.sin(toCity + 1.1) * (a.radius - 2), a.z + Math.cos(toCity + 1.1) * (a.radius - 2), 0);
    } else if (a.type === 'parking' || a.type === 'truck_park') {
      for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const [x, z] = local(a.x, a.z, a.yaw, sx * (a.w / 2 - 1), sz * (a.d / 2 - 1)); if (offRoad(x, z) && !inBuilding(x, z, 1)) lampTall(x, z, a.yaw + Math.PI / 4 * sx * sz); }
    }
    if (a.type === 'scrapyard' || a.type === 'tank_farm' || a.type === 'garden') {
      // perimeter fence, open where a road comes in
      for (const [len, depth, rot] of [[a.w, a.d, 0], [a.d, a.w, Math.PI / 2]]) for (const sgn of [-1, 1]) {
        const n = Math.floor(len / 3), st = len / n;
        for (let i = 0; i < n; i++) {
          const t = -len / 2 + (i + 0.5) * st;
          const [x, z] = local(a.x, a.z, a.yaw, rot ? sgn * depth / 2 : t, rot ? t : sgn * depth / 2);
          if (!dry(x, z) || !roadClear(x, z, 1.2) || inBuilding(x, z, 0.3)) continue;
          put('fence', x, z, a.yaw + rot, 1, { sx: st / 3 });
        }
      }
    }
    if (a.type === 'scrapyard') {
      for (let c = 0; c < 26; c++) {          // junk piles
        const [cx, cz] = local(a.x, a.z, a.yaw, rng.range(-a.w / 2 + 8, a.w / 2 - 8), rng.range(-a.d / 2 + 8, a.d / 2 - 8));
        if (!offRoad(cx, cz) || !roadClear(cx, cz, 4) || inBuilding(cx, cz, 4)) continue;
        if (c % 3 === 0) put('covcar', cx, cz, rng.range(0, TAU));
        const set = c % 2 ? ['tyre', 'tyre', 'tyre', 'barrelA', 'bag'] : ['barrelA', 'barrelB', 'crate', 'crate', 'pcrate', 'tyre'];
        for (let i = 0; i < 9; i++) {
          const an = rng.range(0, TAU), r = rng.range(c % 3 === 0 ? 2.8 : 0.3, 4.6), x = cx + Math.cos(an) * r, z = cz + Math.sin(an) * r;
          if (offRoad(x, z) && roadClear(x, z, 1.5) && !inBuilding(x, z, 1) && keep(rng)) clutter(x, z, rng, set);
        }
      }
    }
    if (a.type === 'garden') for (let i = 0; i < 46; i++) {
      const [x, z] = local(a.x, a.z, a.yaw, rng.range(-a.w / 2 + 3, a.w / 2 - 3), rng.range(-a.d / 2 + 3, a.d / 2 - 3));
      if (offRoad(x, z) && roadClear(x, z, 2) && !inBuilding(x, z, 2.5)) tree(rng.pick(['cypress', 'cypress', 'palm', 'olive', 'shrub']), x, z, rng, 1);
    }
    if (a.type === 'container_yard' || a.type === 'quay') {
      const n = a.type === 'quay' ? 26 : 10;
      for (let i = 0; i < n; i++) {
        const along = rng.range(-0.46, 0.46), sgn = rng.sign();
        const [x, z] = a.w > a.d ? local(a.x, a.z, a.yaw, along * a.w, sgn * (a.d / 2 - 1.2)) : local(a.x, a.z, a.yaw, sgn * (a.w / 2 - 1.6), along * a.d);
        if (offRoad(x, z) && roadClear(x, z, 0.5) && !inBuilding(x, z, 1) && !nearLandmark(x, z, 2) && keep(rng)) clutter(x, z, rng, ['barrelA', 'barrelB', 'crate', 'crate', 'pcrate', 'tyre']);
      }
    }
  });
  /**
   * Dense walkable forest (Belgrad Ormanı, Polonezköy, Emirgan …, wave 3): a jittered 5.5 m candidate lattice thinned by
   * value-noise stands and clearings; trunks keep ≥ MIN_GAP between centres (walkable gaps ≥ 2.5 m — tree colliders are
   * 0.2–0.34 m half-width boxes), clear of the walking trails, roads, the trailhead, signs and the off-road track /
   * stream (inside the relief only sparse trees off the driving lines, the full forest on its 30 m margin). Stands:
   * pine / cypress groups and broadleaf (plane) groups; undergrowth shrubs fill some of the rejected candidates.
   * Forest density = 0.25 + 0.75 · quality.vegetation (the forest stays a forest on potato, at about half the trees).
   */
  function denseForest(a, rng, D) {
    const STEP = 5.5, hw = a.w / 2, hd = a.d / 2, fv = 0.25 + 0.75 * Math.min(1, vegDensity);
    for (let lx = -hw + 3; lx < hw - 2; lx += STEP) for (let lz = -hd + 3; lz < hd - 2; lz += STEP) {
      const [x, z] = local(a.x, a.z, a.yaw, lx + rng.range(-2.1, 2.1), lz + rng.range(-2.1, 2.1));
      const r0 = rng.next(), r1 = rng.next(), r2 = rng.next();
      const n = valueNoise2(x / 85, z / 85, 31);
      let dens = D * smooth01((n - 0.2) / 0.2);
      let inRelief = false;
      if (relief && relief.inside(x, z)) {
        inRelief = true;
        const m = relief.meta, dEdge = Math.min(x - m.x0, m.x1 - x, z - m.z0, m.z1 - z);
        if (relief.trackDist(x, z) < 15) continue;                       // the track runs out through the margin to the trailhead
        if (dEdge > 30) {
          if (relief.trackDist(x, z) < 16 || relief.streamDist(x, z) < 12 || relief.slopeAt(x, z) > 0.3) continue;
          dens *= 0.22;
        }
      }
      if (r0 > dens * 0.62 * fv) {
        if (!inRelief && r1 < 0.11 * D * fv && forestFree(x, z, 1.2) && clearOfTrunks(x, z, 1.4)) put('shrub', x, z, r2 * TAU, 0.8 + r1 * 4, { sy: 0.7 + r2 * 0.6, tint: LEAF_TINTS[(r1 * 50 | 0) % LEAF_TINTS.length] });
        continue;
      }
      if (!forestFree(x, z, 2.4) || !clearOfTrunks(x, z, MIN_GAP)) continue;
      const st = valueNoise2(x / 150, z / 150, 47);
      // broadleaf stands: oak + beech (Belgrad / Polonezköy woods), mixed stands blend them with pine and cypress
      const kind = st > 0.6 ? (r1 < 0.8 ? 'pine' : 'cypress') : st < 0.34 ? (r1 < 0.46 ? 'oak' : r1 < 0.9 ? 'beech' : 'olive') : r1 < 0.25 ? 'oak' : r1 < 0.5 ? 'beech' : r1 < 0.85 ? 'pine' : 'cypress';
      const sc = (0.92 + r2 * 0.45) * (kind === 'cypress' ? 0.9 : 1);
      put(kind, x, z, r1 * 997 % TAU, sc, { sy: sc * (0.95 + r0 * 0.2), tint: LEAF_TINTS[(r2 * 50 | 0) % LEAF_TINTS.length] });
      if (!inRelief && r2 < 0.5) put('shadow', x + 0.4, z + 0.3, 0, (kind === 'cypress' ? 2.6 : kind === 'olive' ? 5 : 7.5) * sc, { y: gy(x, z) + 0.04 });
      addTrunk(x, z);
    }
  }
  /** Spot free for a forest tree / shrub: dry grass or relief ground, off roads, trails, buildings, landmarks, signs, the trailhead and the clearings. */
  function forestFree(x, z, trailPad) {
    if (nearTrail(x, z, trailPad) || inClearing(x, z)) return false;
    if (th && Math.abs(x - th.x) < th.w / 2 + 4 && Math.abs(z - th.z) < th.d / 2 + 4) return false;
    for (const sg of signs) if ((x - sg.x) * (x - sg.x) + (z - sg.z) * (z - sg.z) < 16) return false;
    if (!roadClear(x, z, 2.5) || (!(relief && relief.inside(x, z)) && layout.isWater(x, z))) return false;   // (woods areas are reserved grass)
    return !inBuilding(x, z, 3) && !nearLandmark(x, z, 3);
  }
  function clearOfTrunks(x, z, gap) {
    const cx = Math.floor(x / TC), cz = Math.floor(z / TC);
    for (let i = cx - 1; i <= cx + 1; i++) for (let k = cz - 1; k <= cz + 1; k++) {
      const l = trunks.get(i * 65536 + k); if (!l) continue;
      for (let q = 0; q < l.length; q += 2) { const dx = l[q] - x, dz = l[q + 1] - z; if (dx * dx + dz * dz < gap * gap) return false; }
    }
    return true;
  }
  function addTrunk(x, z) { const k = Math.floor(x / TC) * 65536 + Math.floor(z / TC); let l = trunks.get(k); if (!l) trunks.set(k, l = []); l.push(x, z); }
  /**
   * Vacant-lot fill areas (layoutFill.js / layoutFillKinds.js), dressed by `kind` on jittered lattices so that no stretch
   * of a lot is bare (playgrounds, pitches, markets, tea gardens, car parks, petrol forecourts, yards, cemeteries,
   * fields with crop rows, olive groves, orchards, gardens, small woods …). Vegetation honours quality.vegetation (tree()),
   * furniture quality.propDensity (keep()); every list is capped per area.
   */
  function fillProps(a, rng) {
    const hw = a.w / 2, hd = a.d / 2, k = a.kind;
    // fill lots are vacant by construction (off roads + sidewalks, the shore strip, landmarks, trails; their own buildings sit in
    // disjoint sub-rects): only a cheap building test (cost: thousands of lots on phones)
    const free = (x, z) => !inBuilding(x, z, 0.4);
    /** jittered lattice over the area (inset pad), fn(x, z, i, j) → true when it placed something; ≤ cap placements */
    const lattice = (step, pad, jit, cap, fn, cover = false) => {
      // cover lattices on big lots: widen the step (≤ 15 m, so nothing stays bare) instead of leaving the far part empty
      const area = Math.max(1, (a.w - 2 * pad) * (a.d - 2 * pad));
      if (cover) { step = Math.min(15, Math.max(step, Math.sqrt(area / cap))); cap = Math.max(cap, Math.ceil(area / 225) + 4); }
      let n = 0; cap = Math.max(1, Math.round(cap * fd));
      const nx = Math.max(1, Math.floor((a.w - 2 * pad) / step) + 1), nz = Math.max(1, Math.floor((a.d - 2 * pad) / step) + 1);
      const sx = nx > 1 ? (a.w - 2 * pad) / (nx - 1) : 0, sz = nz > 1 ? (a.d - 2 * pad) / (nz - 1) : 0;
      for (let j = 0; j < nz && n < cap; j++) for (let i = 0; i < nx && n < cap; i++) {
        const x = a.x + (nx > 1 ? -hw + pad + i * sx : 0) + rng.range(-jit, jit), z = a.z + (nz > 1 ? -hd + pad + j * sz : 0) + rng.range(-jit, jit);
        if (free(x, z) && fn(x, z, i, j)) n++;
      }
      return n;
    };
    /** points along the perimeter, inset `inset`, every `step` m: fn(x, z, yaw of the side, segment length) */
    const ring = (inset, step, fn) => {
      for (const [len, rot] of [[a.w, 0], [a.d, 1]]) for (const sg of [-1, 1]) {
        const L = len - 2 * inset, n = Math.max(1, Math.round(L / step)), st = L / n;
        for (let i = 0; i < n; i++) {
          const t = -L / 2 + (i + 0.5) * st, x = rot ? a.x + sg * (hw - inset) : a.x + t, z = rot ? a.z + t : a.z + sg * (hd - inset);
          if (free(x, z)) fn(x, z, rot ? Math.PI / 2 : 0, st);
        }
      }
    };
    const fence = (inset = 0.6, seg = 10) => { if (density >= 0.45 || rng.chance(density * 2)) ring(inset, seg, (x, z, yaw, st) => put('fence', x, z, yaw, 1, { sx: st / 3 })); };
    const fd = Math.max(0.35, Math.min(1, density));                 // caps of the lattices scale with quality.propDensity
    const district = layout.districtAt(a.x, a.z), dk = district.id, key = district.key;
    const sp = dk === 'kordon' ? ['palm', 'plane', 'pine'] : dk === 'eski_carsi' ? ['plane', 'cypress', 'olive'] : dk === 'yamaclar' ? ['pine', 'oak', 'plane', 'cypress'] : ['plane', 'plane', 'pine', 'cypress'];
    const T = (x, z, kind, s = 1) => tree(kind || rng.pick(sp), x, z, rng, s);
    const G = (x, z, kind, s = 1) => tree(kind, x, z, rng, s, false);          // grove / wood / hedge tree: no ground shadow quad
    switch (k) {
      case 'oyun': case 'park': case 'site': {
        ring(2, 11, (x, z) => G(x, z, rng.chance(0.35) ? 'shrub' : rng.pick(sp)));
        const cx = a.x, cz = a.z, play = k !== 'park' && a.w > 16 && a.d > 16;
        lattice(10, 6, 2.2, 40, (x, z, i, j) => {
          if (play && Math.hypot(x - cx, z - cz) < 7) return false;
          if ((i + j) % 3 === 0 && keep(rng, 0.9)) { put('bench', x, z, Math.atan2(cx - x, cz - z), 1.45); return true; }
          return T(x, z);
        }, true);
        if (play) {                                                  // play corner: seats round a shade parasol, bins, a lamp
          put('parasol', cx, cz, 0, 1.4, { tint: rng.pick(PARASOL_TINTS) });
          for (let i = 0; i < 4; i++) { const an = i * Math.PI / 2 + 0.4; put('seat', cx + Math.sin(an) * 4.2, cz + Math.cos(an) * 4.2, an + Math.PI); }
          put('bin', cx + 5.6, cz + 1, 0);
        }
        if (a.w > 30 && a.d > 30) lattice(36, 6, 1, 2, (x, z) => { lamp(x, z, rng.range(0, TAU), true); return true; });
        break;
      }
      case 'halisaha': {
        fence(0.5, 6);
        for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const x = a.x + sx * (hw - 1.2), z = a.z + sz * (hd - 1.2); if (free(x, z, 0.5)) lampTall(x, z, Math.atan2(-sx, -sz)); }
        const long = a.w > a.d;
        for (const sg of [-1, 1]) {                                  // goals: two barriers + a crossbar stand-in at each end
          const x = long ? a.x + sg * (hw - 3) : a.x, z = long ? a.z : a.z + sg * (hd - 3);
          if (free(x, z, 0.5)) put('barrier', x, z, long ? 0 : Math.PI / 2, 0.8);
        }
        for (let i = -1; i <= 1; i++) { const x = long ? a.x + i * 6 : a.x + hw - 1.6, z = long ? a.z + hd - 1.6 : a.z + i * 6; if (free(x, z, 0.5) && keep(rng)) put('bench', x, z, long ? Math.PI : -Math.PI / 2, 1.45); }
        break;
      }
      case 'piknik': {
        lattice(16, 6, 3, 8, (x, z) => {
          if (!keep(rng, 0.8)) return false;
          const yaw = rng.range(0, TAU); put('table', x, z, yaw);
          for (const sd of [-1, 1]) { const [bx, bz] = local(x, z, yaw, 0, sd * 1.6); put('bench', bx, bz, yaw + (sd > 0 ? Math.PI : 0), 1.45); }
          if (rng.chance(0.4)) put('wbarrel', x + 3.2, z + 1.5, rng.range(0, TAU));
          return true;
        });
        lattice(13, 3, 3.5, 35, (x, z) => (rng.chance(0.75) ? G(x, z, rng.pick(['pine', 'oak', 'beech', 'pine'])) : false), true);
        break;
      }
      case 'pazar': {                                                // stall rows (table + parasol + crates)
        let n = 0;
        for (let z = a.z - hd + 3.5; z < a.z + hd - 3 && n < 40; z += 7) for (let x = a.x - hw + 3; x < a.x + hw - 2.5 && n < 40; x += 4.2) {
          if (!free(x, z) || !keep(rng, 0.92)) continue;
          put('table', x, z, 0); put('parasol', x, z, 0, rng.range(1.05, 1.2), { tint: rng.pick(PARASOL_TINTS) });
          if (rng.chance(0.6)) clutter(x + rng.range(-0.8, 0.8), z + 1.3, rng, ['crate', 'pcrate', 'pcrate', 'bag']);
          n++;
        }
        lattice(40, 2, 0, 2, (x, z) => { lamp(x, z, 0, true); return true; });
        break;
      }
      case 'avlu': break;                                            // the mosque landmark fills its courtyard
      case 'okul': {
        fence(0.5, 8);
        ring(2.5, 12, (x, z) => T(x, z, rng.chance(0.5) ? 'cypress' : 'plane'));
        lattice(14, 7, 2, 12, (x, z, i, j) => { if ((i + j) % 2) { put('bench', x, z, rng.range(0, TAU), 1.45); return true; } return rng.chance(0.5) ? T(x, z) : (put('bin', x, z, 0), true); }, true);
        lattice(30, 4, 0, 3, (x, z) => { lamp(x, z, 0, true); return true; });
        break;
      }
      case 'cay': {                                                  // çay bahçesi: tables under plane trees
        lattice(7, 3, 0.6, 9, (x, z, i, j) => { if ((i % 3 === 1 && j % 3 === 1)) return T(x, z, 'plane', 1.1); if (!keep(rng, 0.85)) return false; cafeSet(x, z, rng.range(0, TAU), rng); return true; });
        lattice(12, 4, 2, 8, (x, z) => T(x, z, 'plane', 1.1), true);
        lattice(40, 2, 0, 2, (x, z) => { lamp(x, z, 0, true); return true; });
        break;
      }
      case 'meydan': {
        lattice(11, 4, 1.5, 24, (x, z, i, j) => { const q = (i + j) % 3; if (q === 0) return T(x, z, 'plane'); if (q === 1) { put(rng.chance(0.6) ? 'bench' : 'planter', x, z, rng.range(0, TAU), 1.45); return true; } if (keep(rng)) { pot(x, z, rng); return true; } return false; }, true);
        lattice(34, 3, 0, 2, (x, z) => { lamp(x, z, 0, true); return true; });
        break;
      }
      case 'otopark': case 'tir': {
        lattice(28, 1.5, 0, 6, (x, z) => { lampTall(x, z, rng.range(0, TAU)); return true; });
        if (k === 'otopark') {
          ring(0.8, 9, (x, z) => { if (keep(rng, 0.8)) G(x, z, 'shrub'); });
          // long-stay cars under tarps (cheap static instances; the live parked cars come from the lot bays)
          lattice(8, 5, 0.6, 16, (x, z, i) => { if (i % 2 || !keep(rng, 0.7)) return false; put('covcar', x, z, rng.chance(0.5) ? 0 : Math.PI); return true; });
        }
        else {
          ring(1.2, 12, (x, z) => { if (keep(rng, 0.6)) clutter(x, z, rng, ['tyre', 'tyre', 'barrelA', 'barrelB', 'pcrate']); });
          lattice(14, 12, 2, 10, (x, z, i, j) => { if ((i + j) % 4 === 0) { put('covcar', x, z, rng.range(0, TAU)); return true; } if ((i + j) % 2) { put('barrier', x, z, rng.chance(0.5) ? 0 : Math.PI / 2, 1.1); return true; } clutter(x, z, rng, ['tyre', 'barrelA', 'pcrate']); return true; }, true);
        }
        break;
      }
      case 'akaryakit': {                                            // forecourt: pump islands (utility boxes), bollards, masts
        const long = a.w >= a.d, n = Math.min(3, Math.max(1, Math.floor((long ? a.w : a.d) / 9)));
        for (let i = 0; i < n; i++) {
          const t = (i - (n - 1) / 2) * 8, x = long ? a.x + t : a.x, z = long ? a.z : a.z + t;
          if (!free(x, z, 0.5)) continue;
          put('ubox', x, z, long ? 0 : Math.PI / 2, 1.2);
          for (const sg of [-1, 1]) { const bx = long ? x + sg * 1.3 : x, bz = long ? z : z + sg * 1.3; put('bollard', bx, bz, 0); }
        }
        ring(1, 12, (x, z, yaw) => lampTall(x, z, yaw));
        break;
      }
      case 'depo': case 'hurda': case 'tasocagi': {
        fence(0.6, k === 'tasocagi' ? 10 : 8);
        const set = k === 'depo' ? ['pcrate', 'crate', 'crate', 'barrelB', 'pcrate'] : k === 'hurda' ? ['tyre', 'tyre', 'barrelA', 'bag', 'crate'] : ['barrier', 'tyre', 'barrelA', 'crate'];
        lattice(12, 4, 2.5, 12, (x, z) => {
          if (!keep(rng, 0.85)) return false;
          if (k === 'tasocagi' && rng.chance(0.4)) { put('barrier', x, z, rng.range(0, TAU), 1.2); put('barrier', x + 1.6, z + 0.4, rng.range(0, TAU), 1.2); return true; }
          if (k !== 'depo' && rng.chance(0.18)) { put('covcar', x, z, rng.range(0, TAU)); return true; }
          for (let q = rng.chance(0.5) ? 1 : 0; q < 2; q++) clutter(x + rng.range(-1.5, 1.5), z + rng.range(-1.5, 1.5), rng, set);
          return true;
        }, true);
        if (k !== 'hurda') lattice(40, 2, 0, 2, (x, z) => { lampTall(x, z, rng.range(0, TAU)); return true; });
        break;
      }
      case 'mezarlik': {                                             // cemetery: cypress rows + headstones (short posts)
        fence(0.5, 8);
        lattice(9, 2.5, 0.4, 16, (x, z) => (rng.chance(0.6) ? G(x, z, rng.chance(0.85) ? 'cypress' : 'olive') : false), true);
        let n = 0;
        for (let z = a.z - hd + 2.5; z < a.z + hd - 2 && n < 24; z += 4) for (let x = a.x - hw + 2.2; x < a.x + hw - 2 && n < 24; x += 3) {
          if (rng.chance(0.5) || !free(x, z) || !keep(rng)) continue;
          put('bollard', x, z, 0, rng.range(0.9, 1.15)); n++;
        }
        break;
      }
      case 'tarla': {                                                // fenced field, hedge trees, crop rows on most fields
        if (rng.chance(0.6)) fence(0.6, 15);
        ring(2.5, 20, (x, z) => { if (rng.chance(0.45)) G(x, z, rng.pick(['oak', 'olive', 'cypress', 'plane'])); });
        if (rng.chance(0.65)) {
          let n = 0; const tint = rng.pick(LEAF_TINTS), rowsAlongX = rng.chance(0.5);
          for (let v = -(rowsAlongX ? hd : hw) + 4; v < (rowsAlongX ? hd : hw) - 4 && n < 50; v += 7) for (let t = -(rowsAlongX ? hw : hd) + 4; t < (rowsAlongX ? hw : hd) - 4 && n < 50; t += 6) {
            if (rng.next() >= vegDensity) continue;
            const x = a.x + (rowsAlongX ? t : v), z = a.z + (rowsAlongX ? v : t);
            if (!free(x, z)) continue;
            put('shrub', x, z, rng.range(0, TAU), 0.75, { sx: 1.3, sy: 0.32, sz: 0.75, tint }); n++;
          }
        } else lattice(18, 6, 4, 8, (x, z) => { clutter(x, z, rng, ['wbarrel', 'bag', 'pcrate']); return true; }, true);   // fallow: hay / sacks
        break;
      }
      case 'zeytinlik': case 'meyve': {
        if (rng.chance(0.4)) fence(0.6, 15);
        const step = k === 'zeytinlik' ? 11 : 10;
        lattice(step, 3, 0.5, 120, (x, z) => (k === 'zeytinlik' ? G(x, z, 'olive', rng.range(0.9, 1.15)) : G(x, z, rng.chance(0.6) ? 'plane' : 'olive', rng.chance(0.6) ? 0.55 : 0.85)), true);
        break;
      }
      case 'bahce': {
        lattice(9, 2.5, 1.5, 24, (x, z, i, j) => {
          if ((i + j) % 4 === 1 && keep(rng, 0.7)) { if (rng.chance(0.5)) cafeSet(x, z, rng.range(0, TAU), rng); else pot(x, z, rng); return true; }
          return G(x, z, rng.pick(['olive', 'plane', 'cypress', 'shrub']), rng.chance(0.5) ? 0.6 : 0.9);
        }, true);
        break;
      }
      case 'koru': {
        const woodSp = dk === 'yamaclar' && (key === 'belgrad' || key === 'polonezkoy') ? ['oak', 'beech', 'pine', 'oak'] : ['pine', 'pine', 'oak', 'cypress', 'plane'];
        lattice(14, 3, 3.5, 160, (x, z) => (rng.chance(0.9) ? G(x, z, rng.pick(woodSp), rng.range(0.95, 1.3)) : false), true);
        break;
      }
      default: {
        lattice(12, 4, 2, 30, (x, z) => T(x, z));
      }
    }
  }
  // ---- sahil (wave 3b "İstanbul havası"): the bare shore strip everywhere outside the authored promenades becomes a
  // seaside walk — a tree row, benches facing the water, old lanterns, the odd çay table and fisherman's chair / bucket.
  {
    const B = layout.bounds, ST = 9, rng = root.fork(9100);
    // (build-time bake: bit set of the lattice points inside the band — the others are skipped without evaluating offshore)
    const mask = data.bake && data.bake.bytes ? data.bake.bytes('sahil') : null, M = mask && mask.length === sahilBytes(B) ? mask : null;
    let li = -1;
    for (let z = B.minZ + 20; z < B.maxZ - 20; z += ST) for (let x = B.minX + 20; x < B.maxX - 20; x += ST) {
      li++;
      if (M && !(M[li >> 3] & (1 << (li & 7)))) continue;
      const u = offshore(x, z);
      if (u < -16 || u > -5) continue;
      const px = x + rng.range(-1.5, 1.5), pz = z + rng.range(-1.5, 1.5);
      if (!offRoad(px, pz) || inBuilding(px, pz, 1.5) || nearLandmark(px, pz, 2) || inReserved(px, pz) || !roadClear(px, pz, 2)) continue;
      const sf = layout.surfaceAt(px, pz); if (sf === 'sand' || sf === 'water') continue;
      const dk = layout.districtAt(px, pz).id;
      // seaward direction (offshore grows towards the water)
      const gx = offshore(px + 2, pz) - offshore(px - 2, pz), gz = offshore(px, pz + 2) - offshore(px, pz - 2), face = Math.atan2(gx, gz);
      const h = ((Math.floor(x / ST) * 73856093) ^ (Math.floor(z / ST) * 19349663)) >>> 0, q = h % 7;
      if (u > -10) {                                               // water's edge: benches, lanterns, fishermen
        if (q === 0) lamp(px, pz, face, true);
        else if (q === 2 || q === 5) { if (keep(rng, 0.9)) put('bench', px, pz, face + Math.PI, 1.45); }
        else if (q === 3 && keep(rng, 0.5)) { put('chair', px, pz, face); put('wbarrel', px + Math.sin(face + 1.6) * 0.8, pz + Math.cos(face + 1.6) * 0.8, 0, 0.45); }
      } else if (q % 2 === 0) tree(dk === 'kordon' && q === 0 ? 'palm' : q === 4 ? 'cypress' : 'plane', px, pz, rng, 0.95);
      else if (q === 3 && keep(rng, 0.4)) cafeSet(px, pz, rng.range(0, TAU), rng);
    }
  }
  // benches + lanterns along park paths
  for (const p of paths) {
    if (p.kind !== 'path' || p.length < 12) continue;
    const mx = (p.ax + p.bx) / 2, mz = (p.az + p.bz) / 2;
    if (!areas.some((a) => a.type === 'park' && a.shape === 'rect' && inArea(a, mx, mz))) continue;
    const rng = root.fork(3000 + p.id), dx = (p.bx - p.ax) / p.length, dz = (p.bz - p.az) / p.length;
    for (let d = 6, i = 0; d < p.length - 4; d += 9, i++) {
      const side = i % 2 ? 1 : -1, x = p.ax + dx * d - dz * side * 2.1, z = p.az + dz * d + dx * side * 2.1;
      if (!offRoad(x, z) || nearLandmark(x, z)) continue;
      if (i % 2) lamp(x, z, Math.atan2(dz * side, -dx * side), true); else if (keep(rng, 0.9)) put('bench', x, z, Math.atan2(dz * side, -dx * side), 1.45);
    }
  }

  // =============================================================================================== buildings
  for (const b of buildings) {
    const rng = root.fork(5000 + b.id);
    const front = (lx, out) => local(b.x, b.z, b.yaw, lx, b.d / 2 + out), backF = (lx, out) => local(b.x, b.z, b.yaw, lx, -b.d / 2 - out);
    if ((b.style === 'workshop' || b.style === 'warehouse') && rng.chance(0.55)) {
      const n = rng.int(1, 3);
      for (let i = 0; i < n; i++) {
        const [x, z] = front(rng.range(-0.42, 0.42) * b.w, 0.7);
        if (offRoad(x, z) && !inBuilding(x, z, 0.1) && roadClear(x, z, -1.2) && keep(rng)) clutter(x, z, rng, b.style === 'workshop' ? ['tyre', 'tyre', 'barrelA', 'pcrate', 'crate'] : ['crate', 'crate', 'barrelB', 'barrelA', 'pcrate']);
      }
    }
    if (b.style === 'warehouse' || (b.style === 'workshop' && rng.chance(0.4))) {
      const y = Math.min(b.height - 0.9, 4.6);
      if (y > 2.4) for (const s of b.w > 22 ? [-0.3, 0.3] : [0]) { const [x, z] = front(s * b.w, 0.02); put('seclight', x, z, b.yaw, 1.6, { y }); put('glow', ...front(s * b.w, 0.2), b.yaw, 1, { y: y + 0.42, sx: 0.3, sy: 0.05, sz: 0.2, ok: 'seclight', oi: items.seclight.length - 1 }); }
    }
    if ((b.style === 'shop' || b.style === 'workshop' || b.style === 'apartment') && rng.chance(0.3) && keep(rng)) {
      const [x, z] = backF(rng.range(-0.3, 0.3) * b.w, 0.2);
      if (!inBuilding(x, z, 0) && dry(x, z)) put('aircon', x, z, b.yaw + Math.PI, 1, { y: Math.min(b.height - 1, 2.7) });
    }
  }

  // =============================================================================================== free greenery
  {
    const rng = root.fork(8101), b = layout.bounds;
    const SPARSE = { belgrad: 0.45, polonezkoy: 0.45, kilyos: 0.6, riva: 0.6, tarabya: 0.7, rumelikavagi: 0.7, anadolukavagi: 0.7 };   // the wide open north of the square map
    const DENS = { yamaclar: 1, kordon: 0.5, eski_carsi: 0.3, merkez: 0.25, sanayi: 0.12, liman: 0.06 };
    const SP = { yamaclar: ['cypress', 'cypress', 'pine', 'olive', 'shrub'], kordon: ['palm', 'pine', 'shrub'], eski_carsi: ['olive', 'cypress', 'plane'], merkez: ['plane', 'shrub', 'cypress'], sanayi: ['pine', 'shrub'], liman: ['shrub'] };
    const tries = Math.round(5200 * Math.max(1, 0.7 * (b.maxX - b.minX) * (b.maxZ - b.minZ) / 3.6e6));   // tuned on the 3.6 km² map
    for (let i = 0; i < tries; i++) {
      const x = rng.range(b.minX, b.maxX), z = rng.range(b.minZ, b.maxZ), r = rng.next();
      const d = layout.districtAt(x, z); if (!d || r > (DENS[d.id] || 0) * (SPARSE[d.key] || 1)) continue;
      if (!dry(x, z) || layout.surfaceAt(x, z) === 'sand' || inReserved(x, z) || nearLandmark(x, z, 3) || inBuilding(x, z, 2.2) || !roadClear(x, z, 1.6) || nearPath(x, z, 2)) continue;
      if (layout.surfaceAt(x, z) === 'sidewalk' || layout.surfaceAt(x, z) === 'asphalt') continue;
      tree(rng.pick(SP[d.id] || ['shrub']), x, z, rng, 1);
    }
  }

  // Belgrad Ormanı: picnic sets in the clearings, tyre walls along the off-road track, barrels at the trailhead
  {
    const rng = root.fork(8202);
    for (const c of forest.clearings) {
      if (!offRoad(c.x, c.z)) continue;
      const yaw = rng.range(0, TAU);
      put('table', c.x, c.z, yaw);
      for (const sd of [-1, 1]) { const [bx, bz] = local(c.x, c.z, yaw, 0, sd * 1.6); put('bench', bx, bz, yaw + (sd > 0 ? Math.PI : 0), 1.45); }
      const [nx2, nz2] = local(c.x, c.z, yaw, 3.2, 0); put('bin', nx2, nz2, yaw);
      const [tx, tz] = local(c.x, c.z, yaw, -4.5, 2.5); if (offRoad(tx, tz)) put('wbarrel', tx, tz, rng.range(0, TAU));
    }
    if (relief && layout.offroad) {
      const pts = layout.offroad.track;
      for (let i = 0; i + 1 < pts.length; i++) {
        const [ax, az] = pts[i], [bx, bz] = pts[i + 1], len = Math.hypot(bx - ax, bz - az), dx = (bx - ax) / len, dz = (bz - az) / len;
        for (let d = 10; d < len - 10; d += 34) {
          if (rng.next() < 0.35) continue;
          const sd = rng.chance(0.5) ? 1 : -1, x = ax + dx * d - dz * sd * 13, z = az + dz * d + dx * sd * 13;
          if (!relief.inside(x, z) || relief.slopeAt(x, z) > 0.18 || relief.streamDist(x, z) < 9 || relief.trackDist(x, z) < 11.5) continue;
          const yaw = rng.range(0, TAU), n = rng.int(2, 3);
          for (let k = 0; k < 3; k++) { const ox = x + Math.cos(yaw) * (k - 1) * 0.95, oz = z + Math.sin(yaw) * (k - 1) * 0.95; for (let q = 0; q < n; q++) put('tyre', ox, oz, yaw + q, 1.25, { y: gy(ox, oz) + q * 0.21 }); }
        }
      }
    }
    if (th) for (const [sx, sz] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) { const x = th.x + sx * (th.w / 2 - 1.2), z = th.z + sz * (th.d / 2 - 1.2); if (offRoad(x, z)) put(sx < 0 ? 'barrelA' : 'barrelB', x, z, rng.range(0, TAU)); }
  }

  // billboards listed as landmarks
  landmarks.filter((l) => l.type === 'billboard').forEach((l, i) => put('billboard', l.x, l.z, l.yaw, l.size / 14.3, { uv: ['bb_gazoz', 'bb_baron', 'bb_imbat', 'bb_poyraz'][i % 4], lit: 1 }));

  const counts = {}; let total = 0;
  for (const k in items) { counts[k] = items[k].length; total += items[k].length; }
  counts.total = total;
  return { items, counts };
}
