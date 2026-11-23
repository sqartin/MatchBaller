// City content of Lodos Körfezi on top of the road graph: districts, decks (piers / causeway), paved areas,
// landmarks, buildings and points of interest. Used only by world/layout.js (its header documents the schema).
//
// Everything here is authored in world metres against the street plan of layoutRoads.js; the generic buildings
// are grown along road frontages and rejected wherever they would touch a road corridor, a reserved area,
// a landmark, the shore or another building.
import { obbOverlap, circleObbOverlap, pointInRect, rectCorners, segParam, round2 } from './layoutGeom.js';
import {
  coastX, inlandX, offshore, ISLAND, BEACH_WIDTH, KORDON_OFFSET, PALM_OFFSET, PORT_Z1,
} from './layoutCoast.js';
import { kordonX, palmiyeX, seaNormal, FERRY_Z, FERRIS_Z, ROUNDABOUT, CLOCK_SQUARE } from './layoutRoads.js';

export const DISTRICTS = Object.freeze({
  merkez: Object.freeze({ id: 'merkez', name: 'Merkez' }),
  eski_carsi: Object.freeze({ id: 'eski_carsi', name: 'Eski Çarşı' }),
  kordon: Object.freeze({ id: 'kordon', name: 'Kordon' }),
  liman: Object.freeze({ id: 'liman', name: 'Liman' }),
  sanayi: Object.freeze({ id: 'sanayi', name: 'Sanayi' }),
  yamaclar: Object.freeze({ id: 'yamaclar', name: 'Yamaçlar' }),
});

/** District of any world position (always one of DISTRICTS; the bay and the island belong to Kordon). */
export function districtAt(x, z) {
  const D = DISTRICTS;
  if (z < -330) return x < -330 ? D.liman : D.sanayi;
  if (x < -80) {
    if (z > 690) return D.kordon;                       // marina
    if (x < (z < 585 ? palmiyeX(z) : kordonX(z))) return D.kordon;
    return z < 150 ? D.merkez : D.eski_carsi;
  }
  if (x < 250) return D.merkez;
  return z < -30 ? D.sanayi : D.yamaclar;
}

/** Bounds: `world` = playable extent incl. the bay (invisible walls), `land` = extent of the mainland. */
export const BOUNDS = Object.freeze({ minX: -1150, maxX: 930, minZ: -770, maxZ: 770 });
const BUILD_MAX_X = 918, BUILD_MAX_Z = 760;

/** Rect on the shore strip: centre `inland` metres from the waterline at z, w along the coast, d across it (front faces inland). */
function coastRect(z, inland, w, d) {
  const m = (coastX(z + 1) - coastX(z - 1)) * 0.5;
  return { x: inlandX(z, inland), z, w, d, yaw: Math.atan2(1, -m) };
}
/** Rect on a pier axis: starts at point p, runs along unit n; covers s0..s1 along n, `w` wide. */
function axisRect(p, n, s0, s1, w) {
  const s = (s0 + s1) * 0.5;
  return { x: p[0] + n[0] * s, z: p[1] + n[1] * s, w, d: s1 - s0, yaw: Math.atan2(n[0], n[1]) };
}
const ferryBase = () => [kordonX(FERRY_Z), FERRY_Z];
const ferrisBase = () => [coastX(FERRIS_Z), FERRIS_Z];

/** Decks: flat platforms at y = 0 over the water (heightAt returns 0 on them). */
export function authorDecks() {
  const fn = seaNormal(FERRY_Z), wn = seaNormal(FERRIS_Z);
  const D = (id, type, name, r) => ({ id, type, name, x: round2(r.x), z: round2(r.z), w: r.w, d: r.d, yaw: Math.round(r.yaw * 10000) / 10000 });
  return [
    D('causeway', 'bridge', 'Fener Köprüsü', { x: -714, z: 60, w: 268, d: 13, yaw: 0 }),
    D('ferry_pier', 'pier', 'Vapur İskelesi', axisRect(ferryBase(), fn, 40, 176, 18)),
    D('ferry_head', 'pier', 'Vapur İskelesi', axisRect(ferryBase(), fn, 160, 194, 46)),
    D('fun_pier', 'pier', 'Lunapark İskelesi', axisRect(ferrisBase(), wn, -22, 100, 16)),
    D('fun_head', 'pier', 'Lunapark İskelesi', axisRect(ferrisBase(), wn, 92, 142, 50)),
    D('jetty_1', 'jetty', 'Marina', { x: -813, z: 712, w: 62, d: 5, yaw: 0 }),
    D('jetty_2', 'jetty', 'Marina', { x: -813, z: 742, w: 62, d: 5, yaw: 0 }),
  ];
}

function stripPoly(z0, z1, in0, in1) {
  const pts = [];
  for (let z = z0; z <= z1 + 1e-6; z += 20) pts.push([round2(inlandX(z, in0)), z]);
  for (let z = z1; z >= z0 - 1e-6; z -= 20) pts.push([round2(inlandX(z, in1)), z]);
  return pts;
}

/**
 * Areas. shape 'rect' { x, z, w, d, yaw } | 'circle' { x, z, radius } | 'poly' { points, x, z (centroid) }.
 * `reserved` areas keep generic buildings out.
 */
export function authorAreas() {
  const out = [];
  const add = (id, type, name, surface, shape, geo, reserved = true) => { out.push({ id, type, name, surface, shape, reserved, ...geo }); };
  const rect = (x, z, w, d, yaw = 0) => ({ x, z, w, d, yaw });
  const poly = (points) => {
    let sx = 0, sz = 0; for (const p of points) { sx += p[0]; sz += p[1]; }
    return { points, x: round2(sx / points.length), z: round2(sz / points.length) };
  };
  const kerb = KORDON_OFFSET - 12.6;       // seaward edge of the boulevard's sidewalk
  add('beach', 'beach', 'Lodos Plajı', 'sand', 'poly', poly(stripPoly(PORT_Z1, 600, 0, BEACH_WIDTH)), false);
  add('promenade', 'promenade', 'Kordon Yürüyüş Yolu', 'sidewalk', 'poly', poly(stripPoly(PORT_Z1, 640, BEACH_WIDTH, kerb)), false);
  const isl = [];
  for (let i = 0; i < 28; i++) { const a = (i / 28) * Math.PI * 2; isl.push([round2(ISLAND.x + Math.cos(a) * ISLAND.rx), round2(ISLAND.z + Math.sin(a) * ISLAND.rz)]); }
  add('island', 'island', 'Fener Adası', 'grass', 'poly', poly(isl), false);
  // Liman
  add('quay_port', 'quay', 'Liman Rıhtımı', 'sidewalk', 'rect', rect(-694.5, -582.5, 51, 365));
  add('yard_a', 'container_yard', 'Konteyner Sahası A', 'asphalt', 'rect', rect(-580, -650, 136, 78));
  add('yard_b', 'container_yard', 'Konteyner Sahası B', 'asphalt', 'rect', rect(-580, -540, 136, 96));
  add('yard_c', 'container_yard', 'Konteyner Sahası C', 'asphalt', 'rect', rect(-415, -650, 140, 78));
  add('lot_port', 'truck_park', 'Tır Parkı', 'asphalt', 'rect', rect(-415, -540, 130, 90));
  // Merkez
  add('plaza_merkez', 'plaza', 'Cumhuriyet Meydanı', 'sidewalk', 'rect', rect(-142, 10, 96, 72));
  add('park_korfez', 'park', 'Körfez Parkı', 'grass', 'rect', rect(100, 105, 100, 70));
  add('park_imbat', 'park', 'İmbat Parkı', 'grass', 'rect', rect(202, 255, 60, 150));
  add('lot_merkez', 'parking', 'Merkez Otoparkı', 'asphalt', 'rect', rect(205, -182, 56, 70));
  add('roundabout', 'park', ROUNDABOUT.name, 'grass', 'circle', { x: ROUNDABOUT.x, z: ROUNDABOUT.z, radius: ROUNDABOUT.radius - 5 });
  add('stadium', 'stadium', 'Körfez Stadyumu', 'sidewalk', 'rect', rect(35, 480, 142, 112));
  add('lot_stadium', 'parking', 'Stadyum Otoparkı', 'asphalt', 'rect', rect(198, 530, 60, 70));
  // Eski Çarşı
  const sq = CLOCK_SQUARE;
  add('plaza_saat', 'plaza', 'Saat Meydanı', 'sidewalk', 'rect', rect((sq.x0 + sq.x1) * 0.5, (sq.z0 + sq.z1) * 0.5 - 0.5, sq.x1 - sq.x0 - 14, sq.z1 - sq.z0 - 13));
  // Kordon
  add('park_palmiye', 'park', 'Palmiye Parkı', 'grass', 'rect', coastRect(-85, 113, 56, 60));
  add('lot_kordon', 'parking', 'Plaj Otoparkı', 'asphalt', 'rect', coastRect(322, 113, 60, 50));
  add('quay_marina', 'quay', 'Marina', 'sidewalk', 'rect', rect(-703, 723, 166, 66));
  // Sanayi
  add('scrapyard', 'scrapyard', 'Hurdalık', 'dirt', 'rect', rect(150, -685, 200, 130));
  add('tank_farm', 'tank_farm', 'Akaryakıt Tankları', 'dirt', 'rect', rect(720, -690, 220, 120));
  add('lot_sanayi', 'parking', 'Sanayi Otoparkı', 'asphalt', 'rect', rect(480, -535, 64, 60));
  // Yamaçlar
  add('park_zeytinlik', 'park', 'Zeytinlik Parkı', 'grass', 'rect', rect(655, 445, 64, 64));
  add('estate', 'garden', 'Baron Malikânesi', 'grass', 'rect', rect(872, 428, 92, 110));
  add('viewpoint', 'plaza', 'Seyir Terası', 'sidewalk', 'circle', { x: 863, z: 703, radius: 12 });
  for (const a of out) { for (const k of ['x', 'z', 'yaw']) if (a[k] !== undefined) a[k] = Math.round(a[k] * 1000) / 1000; }
  return out;
}

/** Landmarks: { id, type, name, x, z, yaw, size (height, m), radius (footprint clearance, m), w?, d? }. */
export function authorLandmarks(decks) {
  const out = [];
  const L = (type, name, x, z, yaw, size, radius, extra) => { out.push({ id: `${type}_${out.filter((l) => l.type === type).length + 1}`, type, name, x: round2(x), z: round2(z), yaw: Math.round(yaw * 1000) / 1000, size, radius, ...extra }); };
  const head = decks.find((d) => d.id === 'fun_head');
  L('lighthouse', 'Fener', -915, 60, Math.PI / 2, 32, 6);
  L('clock_tower', 'Saat Kulesi', (CLOCK_SQUARE.x0 + CLOCK_SQUARE.x1) * 0.5, (CLOCK_SQUARE.z0 + CLOCK_SQUARE.z1) * 0.5 - 0.5, 0, 28, 4);
  L('ferris_wheel', 'Dönme Dolap', head.x, head.z, head.yaw, 46, 20);
  for (const z of [-450, -540, -630, -715]) L('crane', 'Rıhtım Vinci', -703, z, -Math.PI / 2, 55, 14);
  L('radio_tower', 'Verici Kulesi', 880, -430, 0, 90, 8);
  for (const [x, z] of [[655, -660], [655, -718], [785, -660], [785, -718]]) L('oil_tank', 'Akaryakıt Tankı', x, z, 0, 16, 13);
  L('stadium', 'Körfez Stadyumu', 35, 480, 0, 28, 72, { w: 130, d: 100 });
  L('fountain', 'Cumhuriyet Havuzu', -142, 10, 0, 5, 7);
  L('fountain', 'Lodos Havuzu', ROUNDABOUT.x, ROUNDABOUT.z, 0, 6, 8);
  L('gate', 'Liman Kapısı', -372, -480, Math.PI / 2, 8, 2);
  for (const [x, z, yaw] of [[232, 660, Math.PI], [270, 300, 0], [232, 20, Math.PI], [270, -80, 0]]) L('billboard', 'Reklam Panosu', x, z, yaw, 14, 3);
  return out;
}

// ---------------------------------------------------------------------------------------------- buildings

const AUTHORED = [
  // name (POI), style, roof, x, z, w, d, yaw, height, floors
  ['hospital', 'civic', 'flat', -142, -90, 70, 40, Math.PI, 24, 6],
  ['police_station', 'civic', 'flat', 100, -170, 50, 36, Math.PI, 16, 4],
  ['garage', 'workshop', 'gable', 445, -440, 36, 24, Math.PI, 7, 1],
  ['respray', 'workshop', 'flat', 680, -60, 30, 22, 0, 6.5, 1],
  ['warehouse_13', 'warehouse', 'gable', -580, -420, 90, 50, Math.PI, 12, 1],
  ['marina_workshop', 'workshop', 'gable', -585, 701, 34, 20, Math.PI, 8, 1],
  ['baron_villa', 'villa', 'hip', 872, 434, 32, 22, Math.PI, 11, 3],
];
{ // the beach club sits in the middle of the shore strip and faces the sea
  const r = coastRect(205, (KORDON_OFFSET + PALM_OFFSET) * 0.5 - 8, 46, 24);
  AUTHORED.push(['beach_club', 'hotel', 'flat', r.x, r.z, r.w, r.d, r.yaw + Math.PI, 9, 2]);
}

const YARD_CHANCE = { sanayi: 0.5, yamaclar: 0.45, liman: 0.2, merkez_south: 0.25 };

function zoneOf(x, z) {
  const id = districtAt(x, z).id;
  return id === 'merkez' && z >= 150 ? 'merkez_south' : id;
}

/** Size / spacing recipe for the next building of a zone. */
function recipe(zone, rng, x, z, edge) {
  const R = (a, b) => rng.range(a, b);
  switch (zone) {
    case 'merkez': {
      const dist = Math.hypot(x + 100, z + 110), f = Math.exp(-(dist / 270) * (dist / 270));
      if (rng.chance(0.2 + 0.55 * f)) {
        const h = Math.min(140, 40 + 100 * f * R(0.45, 1.05) + R(0, 12));
        return { style: 'tower', roof: 'flat', w: R(28, 38), d: R(24, 32), setback: R(4, 7), gap: R(10, 16), height: h, floors: Math.round(h / 3.7), clear: 3 };
      }
      const floors = rng.int(4, 10);
      return { style: 'office', roof: 'flat', w: R(28, 44), d: R(20, 30), setback: R(2.5, 5), gap: R(7, 13), height: floors * 3.6, floors, clear: 3 };
    }
    case 'merkez_south': {
      const floors = rng.int(5, 9);
      return { style: 'apartment', roof: rng.chance(0.7) ? 'flat' : 'hip', w: R(20, 30), d: R(14, 18), setback: R(3, 5), gap: R(8, 14), height: floors * 3.1, floors, clear: 3 };
    }
    case 'eski_carsi': {
      const floors = rng.int(2, 4), main = edge.kind !== 'alley' && edge.sidewalk > 2;
      return { style: rng.chance(main ? 0.6 : 0.18) ? 'shop' : 'oldtown', roof: rng.chance(0.6) ? 'gable' : 'hip', w: R(15, 24), d: R(10, 13.5), setback: R(0.8, 1.4), gap: rng.chance(0.6) ? 0 : R(6, 14), height: floors * 3.2, floors, clear: 0 };
    }
    case 'kordon': {
      const k = rng.next();
      if (k < 0.62) { const floors = rng.int(5, 10); return { style: 'hotel', roof: 'flat', w: R(28, 44), d: R(18, 24), setback: R(4, 7), gap: R(8, 14), height: floors * 3.3, floors, clear: 4 }; }
      if (k < 0.88) { const floors = rng.int(4, 6); return { style: 'apartment', roof: 'hip', w: R(18, 26), d: R(14, 18), setback: R(3, 5), gap: R(6, 10), height: floors * 3.1, floors, clear: 3 }; }
      const floors = rng.int(1, 2);
      return { style: 'shop', roof: 'hip', w: R(12, 18), d: R(10, 14), setback: R(2, 4), gap: R(5, 9), height: floors * 3.6, floors, clear: 3 };
    }
    case 'liman':
      return { style: 'warehouse', roof: 'gable', w: R(40, 60), d: R(24, 34), setback: R(5, 8), gap: R(8, 14), height: R(9, 13), floors: 1, clear: 4 };
    case 'sanayi': {
      const k = rng.next();
      if (k < 0.58) return { style: 'workshop', roof: rng.chance(0.5) ? 'flat' : 'gable', w: R(22, 36), d: R(16, 24), setback: R(3, 6), gap: R(13, 24), height: R(5, 8), floors: 1, clear: 2 };
      if (k < 0.9) return { style: 'warehouse', roof: 'gable', w: R(36, 54), d: R(22, 30), setback: R(4, 7), gap: R(14, 26), height: R(8, 12), floors: 1, clear: 3 };
      const floors = rng.int(3, 4);
      return { style: 'office', roof: 'flat', w: R(20, 28), d: R(14, 18), setback: R(3, 5), gap: R(9, 16), height: floors * 3.4, floors, clear: 3 };
    }
    default: { // yamaclar
      const floors = rng.int(2, 3);
      return { style: 'villa', roof: rng.chance(0.65) ? 'hip' : 'gable', w: R(12, 18), d: R(10, 14), setback: R(6, 10), gap: R(26, 42), height: floors * 3.2, floors, clear: 5 };
    }
  }
}

/**
 * Grows buildings along the road frontages. ctx: { rng, nodes, edges, edgeGrid, areas, landmarks, decks, warnings }.
 * edgeGrid must be padded by at least the widest building corridor (see layout.js).
 */
export function generateBuildings(ctx) {
  const { rng, nodes, edges, edgeGrid: grid, areas, landmarks, decks, warnings } = ctx;
  const buildings = [];
  const CELL = 32, hash = new Map();
  const stamp = new Int32Array(edges.length); let tick = 0;
  const corridor = (e) => e.width * 0.5 + e.sidewalk + (e.kind === 'expressway' ? 6 : 0.6);
  const reserved = areas.filter((a) => a.reserved);
  // every junction keeps a disc as wide as its widest corridor free (street corners, sight lines)
  const nodeClear = nodes.map((n) => n.edges.reduce((m, id) => Math.max(m, corridor(edges[id])), 0));

  const free = (b, clear, authored) => {
    const ux = Math.cos(b.yaw), uz = -Math.sin(b.yaw), hx = b.w * 0.5, hz = b.d * 0.5, r = Math.hypot(hx, hz);
    const cs = rectCorners(b);
    for (let i = 0; i < 5; i++) {
      const px = i < 4 ? cs[i][0] : b.x, pz = i < 4 ? cs[i][1] : b.z;
      if (px > BUILD_MAX_X || pz > BUILD_MAX_Z || pz < -BUILD_MAX_Z) return false;
      if (offshore(px, pz) > (pz < -370 || pz > 655 ? -6 : -48)) return false;      // quays may be built up, the beach strip not
    }
    // road corridors and junction discs
    tick++;
    const x0 = Math.max(0, Math.floor((b.x - r - grid.minX) / grid.cell)), x1 = Math.min(grid.nx - 1, Math.floor((b.x + r - grid.minX) / grid.cell));
    const z0 = Math.max(0, Math.floor((b.z - r - grid.minZ) / grid.cell)), z1 = Math.min(grid.nz - 1, Math.floor((b.z + r - grid.minZ) / grid.cell));
    for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) {
      const c = cz * grid.nx + cx;
      for (let k = grid.cellStart[c]; k < grid.cellStart[c + 1]; k++) {
        const ei = grid.cells[k]; if (stamp[ei] === tick) continue; stamp[ei] = tick;
        const e = edges[ei], half = corridor(e);
        if (obbOverlap(b.x, b.z, ux, uz, hx, hz, (e.ax + e.bx) * 0.5, (e.az + e.bz) * 0.5, e.dirX, e.dirZ, e.length * 0.5, half)) return false;
        if (circleObbOverlap(e.ax, e.az, nodeClear[e.a], b.x, b.z, ux, uz, hx, hz)) return false;
        if (circleObbOverlap(e.bx, e.bz, nodeClear[e.b], b.x, b.z, ux, uz, hx, hz)) return false;
      }
    }
    if (!authored) for (const a of reserved) {
      if (a.shape === 'rect') { if (obbOverlap(b.x, b.z, ux, uz, hx, hz, a.x, a.z, Math.cos(a.yaw), -Math.sin(a.yaw), a.w * 0.5, a.d * 0.5, 2)) return false; }
      else if (circleObbOverlap(a.x, a.z, a.radius + 2, b.x, b.z, ux, uz, hx, hz)) return false;
    }
    for (const l of landmarks) if (circleObbOverlap(l.x, l.z, l.radius + 2, b.x, b.z, ux, uz, hx, hz)) return false;
    for (const d of decks) if (obbOverlap(b.x, b.z, ux, uz, hx, hz, d.x, d.z, Math.cos(d.yaw), -Math.sin(d.yaw), d.w * 0.5, d.d * 0.5, 2)) return false;
    // other buildings
    const g0x = Math.floor((b.x - r - 6) / CELL), g1x = Math.floor((b.x + r + 6) / CELL), g0z = Math.floor((b.z - r - 6) / CELL), g1z = Math.floor((b.z + r + 6) / CELL);
    for (let gz = g0z; gz <= g1z; gz++) for (let gx = g0x; gx <= g1x; gx++) {
      const list = hash.get(gx * 8192 + gz); if (!list) continue;
      for (const o of list) {
        const gap = Math.min(clear, o.clear);
        if (obbOverlap(b.x, b.z, ux, uz, hx, hz, o.x, o.z, Math.cos(o.yaw), -Math.sin(o.yaw), o.w * 0.5, o.d * 0.5, gap)) return false;
      }
    }
    return true;
  };
  const commit = (b, clear) => {
    b.clear = clear;
    const r = Math.hypot(b.w, b.d) * 0.5;
    const g0x = Math.floor((b.x - r) / CELL), g1x = Math.floor((b.x + r) / CELL), g0z = Math.floor((b.z - r) / CELL), g1z = Math.floor((b.z + r) / CELL);
    for (let gz = g0z; gz <= g1z; gz++) for (let gx = g0x; gx <= g1x; gx++) {
      const key = gx * 8192 + gz; let list = hash.get(key); if (!list) hash.set(key, (list = []));
      list.push(b);
    }
    buildings.push(b);
  };
  const make = (x, z, w, d, yaw, height, floors, style, roof, poi) => ({
    id: 0, x: round2(x), z: round2(z), w: round2(w), d: round2(d), yaw: Math.round(yaw * 10000) / 10000,
    height: round2(height), floors, style, roof, district: districtAt(x, z).id, seed: (rng.next() * 0x7fffffff) | 0, poi,
  });

  for (const [poi, style, roof, x, z, w, d, yaw, height, floors] of AUTHORED) {
    const b = make(x, z, w, d, yaw, height, floors, style, roof, poi);
    if (!free(b, 2, true)) warnings.push(`authored building "${poi}" collides`);
    commit(b, 3);
  }

  const order = edges.filter((e) => e.kind !== 'expressway' && e.kind !== 'bridge' && !e.ring && e.name !== 'İskele Yolu')
    .sort((p, q) => q.rank - p.rank || p.id - q.id);
  for (const e of order) {
    const half = e.width * 0.5 + e.sidewalk;
    for (const side of [1, -1]) {
      const rx = -e.dirZ * side, rz = e.dirX * side;          // away from the road on this side
      let s = 5, tries = 0;
      while (s < e.length - 9 && tries++ < 200) {
        const px = e.ax + e.dirX * s + rx * (half + 16), pz = e.az + e.dirZ * s + rz * (half + 16);
        const zone = zoneOf(px, pz), q = recipe(zone, rng, px, pz, e);
        const off = half + q.setback + q.d * 0.5;
        const cx = e.ax + e.dirX * (s + q.w * 0.5) + rx * off, cz = e.az + e.dirZ * (s + q.w * 0.5) + rz * off;
        if (s + q.w > e.length - 3 || zoneOf(cx, cz) !== zone) { s += 6; continue; }
        const b = make(cx, cz, q.w, q.d, Math.atan2(-rx, -rz), q.height, q.floors, q.style, q.roof, null);
        if (!free(b, q.clear)) { s += 5; continue; }
        commit(b, q.clear);
        s += q.w + q.gap;
        if (rng.chance(YARD_CHANCE[zone] || 0)) s += rng.range(24, 48);       // open yards / gardens between plots
      }
    }
  }
  buildings.forEach((b, i) => { b.id = i; delete b.clear; });
  return buildings;
}

// ---------------------------------------------------------------------------------------------- POIs

/**
 * Resolves the POI list. Modes: 'kerb' = at the kerb of the nearest road next to the hint, yaw along the traffic on
 * that side · 'lane' = in the carriageway of the named road, yaw along a→b · 'point' = exactly at the hint.
 */
export function resolvePois(ctx) {
  const { edges, buildings, decks, queries, warnings } = ctx;
  const fn = seaNormal(FERRY_Z);
  const ferry = [kordonX(FERRY_Z) + fn[0] * 150, FERRY_Z + fn[1] * 150];
  const funHead = decks.find((d) => d.id === 'fun_head');
  const beachClub = buildings.find((b) => b.poi === 'beach_club');
  const specs = [
    ['ferry_pier', 'Vapur İskelesi', 'start', ferry[0], ferry[1], 'lane', { road: 'İskele Yolu', reverse: true }],
    ['garage', 'Rıza Usta Oto Tamir', 'garage', 445, -440, 'kerb', { road: 'Kalıpçılar Sokağı' }],
    ['safehouse', 'Deniz\'in Evi', 'safehouse', -52, 290, 'kerb', { road: 'Poyraz Caddesi', claim: 'apartment' }],
    ['hospital', 'Lodos Devlet Hastanesi', 'hospital', -142, -90, 'kerb', { road: 'Körfez Caddesi' }],
    ['police_station', 'Emniyet Müdürlüğü', 'police', 100, -170, 'kerb', { road: 'Körfez Caddesi' }],
    ['gun_shop', 'Nişan Av Bayii', 'shop', -236, 300, 'kerb', { claim: 'shop' }],
    ['respray', 'Gökkuşağı Oto Boya', 'respray', 680, -60, 'kerb', { road: 'Marangozlar Sokağı' }],
    ['marina_workshop', 'Selin Tekne Atölyesi', 'workshop', -585, 701, 'kerb', { road: 'Marina Yolu' }],
    ['baron_villa', 'Baron\'un Villası', 'villa', 872, 434, 'kerb', { road: 'Baron Yolu' }],
    ['port_gate', 'Liman Kapısı', 'gate', -372, -476, 'kerb', { road: 'Liman Yolu' }],
    ['warehouse_13', '13 Numaralı Depo', 'warehouse', -580, -420, 'kerb', { road: 'Liman Yolu' }],
    ['container_yard', 'Konteyner Sahası', 'yard', -580, -604, 'kerb', { road: 'Konteyner Yolu' }],
    ['lighthouse', 'Fener Adası', 'landmark', -852, 62, 'kerb', { road: 'Fener Köprüsü' }],
    ['clock_square', 'Saat Meydanı', 'landmark', -296, 376, 'kerb', { road: 'İskele Caddesi' }],
    ['scrapyard', 'Hurdalık', 'yard', 164, -680, 'kerb', { road: 'Hurdalık Yolu' }],
    ['stadium_or_terminal', 'Körfez Stadyumu', 'landmark', 140, 480, 'kerb', { road: 'Stadyum Sokağı' }],
    ['beach_club', 'Mavi Plaj Kulübü', 'club', beachClub ? beachClub.x : inlandX(205, 100), beachClub ? beachClub.z : 205, 'kerb', { road: 'Kordon Bulvarı' }],
    ['viewpoint', 'Seyir Terası', 'landmark', 848, 692, 'kerb', { road: 'Seyir Yolu' }],
    ['expressway_start', 'Çevre Yolu Güney Girişi', 'road', 250, 700, 'lane', { road: 'Çevre Yolu' }],
    ['expressway_end', 'Çevre Yolu Liman Çıkışı', 'road', -250, -480, 'lane', { road: 'Çevre Yolu' }],
    // hidden packages
    ['package_1', 'Gizli Paket', 'package', -928, 78, 'point'],
    ['package_2', 'Gizli Paket', 'package', funHead.x - 18, funHead.z + 18, 'point'],
    ['package_3', 'Gizli Paket', 'package', 222, -738, 'point'],
    ['package_4', 'Gizli Paket', 'package', 815, -738, 'point'],
    ['package_5', 'Gizli Paket', 'package', -640, -682, 'point'],
    ['package_6', 'Gizli Paket', 'package', -712, -590, 'point'],
    ['package_7', 'Gizli Paket', 'package', -318, 331, 'point'],
    ['package_8', 'Gizli Paket', 'package', -28, 541, 'point'],
    ['package_9', 'Gizli Paket', 'package', 143, 76, 'point'],
    ['package_10', 'Gizli Paket', 'package', 868, 708, 'point'],
    ['package_11', 'Gizli Paket', 'package', -840, 742, 'point'],
    ['package_12', 'Gizli Paket', 'package', 906, 470, 'point'],
    // street-race start grids
    ['race_1', 'Yarış: Çevre Yolu Sprinti', 'race', 250, 640, 'lane', { road: 'Çevre Yolu' }],
    ['race_2', 'Yarış: Kordon Turu', 'race', kordonX(-100), -100, 'lane', { road: 'Kordon Bulvarı' }],
    ['race_3', 'Yarış: Körfez Düzlüğü', 'race', 300, -130, 'lane', { road: 'Körfez Caddesi' }],
    ['race_4', 'Yarış: Sanayi Drag', 'race', 560, -300, 'lane', { road: 'Sanayi Caddesi', reverse: true }],
    ['race_5', 'Yarış: Yamaç Virajları', 'race', 345, 601, 'lane', { road: 'Zeytinlik Yolu' }],
    ['race_6', 'Yarış: Otogar Koşusu', 'race', 0, -600, 'lane', { road: 'Otogar Caddesi' }],
  ];
  const pois = [];
  for (const [name, label, type, hx, hz, mode, opt = {}] of specs) {
    const poi = { name, label, type, x: hx, z: hz, yaw: 0, district: '', edge: -1, building: -1 };
    if (mode !== 'point') {
      let best = null, bd = Infinity, bt = 0;
      for (const e of edges) {
        if (opt.road ? e.name !== opt.road : (e.kind === 'expressway' || e.ring)) continue;
        const t = segParam(hx, hz, e.ax, e.az, e.bx, e.bz);
        const d = Math.hypot(e.ax + (e.bx - e.ax) * t - hx, e.az + (e.bz - e.az) * t - hz);
        if (d < bd) { bd = d; best = e; bt = t; }
      }
      if (!best) { warnings.push(`POI "${name}": road not found`); continue; }
      const m = Math.min(0.45, 9 / best.length);
      const t = bt < m ? m : bt > 1 - m ? 1 - m : bt;
      const px = best.ax + (best.bx - best.ax) * t, pz = best.az + (best.bz - best.az) * t;
      let sign = 1, off;
      if (mode === 'lane') {
        sign = opt.reverse && !best.oneWay ? -1 : 1;
        off = best.oneWay ? 0 : best.median * 0.5 + best.lanes * best.laneWidth * 0.5;
      } else {
        const side = (hx - px) * -best.dirZ + (hz - pz) * best.dirX >= 0 ? 1 : -1;   // + = right of a→b
        sign = best.oneWay ? 1 : side;
        off = (best.width * 0.5 - 1.5) * (best.oneWay ? side : 1);
      }
      poi.x = px + -best.dirZ * sign * off; poi.z = pz + best.dirX * sign * off;
      poi.yaw = Math.atan2(best.dirX * sign, best.dirZ * sign);
      poi.edge = best.id;
    }
    // link the building this POI belongs to
    let owner = buildings.find((b) => b.poi === name);
    if (!owner && opt.claim) {
      let bd = 60;
      for (const b of buildings) { if (b.poi) continue; const d = Math.hypot(b.x - hx, b.z - hz); if (d < bd) { bd = d; owner = b; } }
      if (owner) { owner.poi = name; owner.style = opt.claim; } else warnings.push(`POI "${name}": no building nearby`);
    }
    if (owner) poi.building = owner.id;
    if (mode === 'point') {
      // keep hidden packages out of walls
      for (const b of buildings) {
        if (!pointInRect(poi.x, poi.z, b, 1.5)) continue;
        const l = Math.hypot(poi.x - b.x, poi.z - b.z) || 1, push = Math.hypot(b.w, b.d) * 0.5 + 2;
        poi.x = b.x + ((poi.x - b.x) / l) * push; poi.z = b.z + ((poi.z - b.z) / l) * push;
      }
      if (queries.isWater(poi.x, poi.z)) warnings.push(`POI "${name}" is in the water`);
    }
    poi.x = round2(poi.x); poi.z = round2(poi.z); poi.yaw = Math.round(poi.yaw * 10000) / 10000;
    poi.district = districtAt(poi.x, poi.z).id;
    pois.push(poi);
  }
  return pois;
}

/** Surface of a rect / circle area covering the point, or null (the shore strip and the island are analytic, see layout.js). */
export function areaSurfaceAt(areas, x, z) {
  for (let i = 0; i < areas.length; i++) {
    const a = areas[i];
    if (a.shape === 'rect') { if (pointInRect(x, z, a)) return a.surface; }
    else if (a.shape === 'circle') { const dx = x - a.x, dz = z - a.z; if (dx * dx + dz * dz <= a.radius * a.radius) return a.surface; }
  }
  return null;
}
