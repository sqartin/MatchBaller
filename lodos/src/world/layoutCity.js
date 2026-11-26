// City content of the Istanbul map on top of the road graph: districts, decks (piers, the low bridges), paved areas,
// landmarks, buildings and points of interest. Used only by world/layout.js (its header documents the schema).
//
// Everything here is authored in world metres against the street plan of layoutRoads.js / the sites of
// layoutSites.js; the generic buildings are grown along road frontages and rejected wherever they would touch a road
// corridor, a reserved area, a landmark, the shore strip or another building.
import { obbOverlap, circleObbOverlap, pointInRect, pointInPoly, rectCorners, segParam, round2 } from './layoutGeom.js';
import {
  coastX, inlandX, euroX, euroInlandX, offshore, marmaraZ, anMarmaraZ, adalarSdf, ADALAR, BUYUKADA, buyukadaSdf, blackZ, pendX, CAPES, blackInlandZ, groundAt, SEA_LEVEL, ISLAND, BEACH_WIDTH, KORDON_OFFSET, EURO_OFFSET, BEACH_Z0, BEACH_Z1, HALIC, PORT_X,
} from './layoutCoast.js';
import { kordonX, euroRoadX } from './layoutRoads.js';
import {
  BRIDGE, BRIDGES, PIERS, ROUNDABOUT, MOSQUES, GALATA, CLOCK_SQUARE, BAZAAR, ORTAKOY_PLAZA, GALATA_BRIDGE_X, KIZ_KULESI, CAUSEWAY_Z, LIGHTHOUSE_SITE,
  RUMELI_HISARI, ANADOLU_HISARI, FENER_SITE, AIRPORT, MILITARY,
} from './layoutSites.js';

// ---------------------------------------------------------------------------------------------- districts
// Each district has a unique key, a Turkish name, a side and a TYPE: one of the six legacy ids (merkez, eski_carsi,
// kordon, liman, sanayi, yamaclar) that drive the look, traffic mix and pedestrians of other systems.
const DLIST = [
  ['levent', 'Levent', 'merkez', 'avrupa'], ['bebek', 'Bebek', 'kordon', 'avrupa'], ['sisli', 'Şişli', 'merkez', 'avrupa'],
  ['besiktas', 'Beşiktaş', 'merkez', 'avrupa'], ['ortakoy', 'Ortaköy', 'kordon', 'avrupa'], ['beyoglu', 'Beyoğlu', 'eski_carsi', 'avrupa'],
  ['kasimpasa', 'Kasımpaşa', 'sanayi', 'avrupa'], ['fatih', 'Fatih', 'eski_carsi', 'avrupa'], ['sultanahmet', 'Sultanahmet', 'eski_carsi', 'avrupa'],
  ['beylerbeyi', 'Beylerbeyi', 'yamaclar', 'anadolu'], ['uskudar', 'Üsküdar', 'eski_carsi', 'anadolu'], ['altunizade', 'Altunizade', 'merkez', 'anadolu'],
  ['haydarpasa', 'Haydarpaşa', 'liman', 'anadolu'], ['hasanpasa', 'Hasanpaşa', 'sanayi', 'anadolu'], ['kadikoy', 'Kadıköy', 'merkez', 'anadolu'],
  ['moda', 'Moda', 'kordon', 'anadolu'],
  ['sariyer', 'Sarıyer', 'yamaclar', 'avrupa'], ['yenikapi', 'Yenikapı', 'kordon', 'avrupa'], ['adalar', 'Adalar', 'kordon', 'avrupa'],
  ['kandilli', 'Kandilli', 'yamaclar', 'anadolu'], ['camlica', 'Çamlıca', 'yamaclar', 'anadolu'], ['fenerbahce', 'Fenerbahçe', 'kordon', 'anadolu'],
  ['bostanci', 'Caddebostan', 'kordon', 'anadolu'],
  // the third enlargement (western / eastern outskirts)
  ['kagithane', 'Kağıthane', 'merkez', 'avrupa'], ['bayrampasa', 'Bayrampaşa', 'sanayi', 'avrupa'], ['eyup', 'Eyüp', 'eski_carsi', 'avrupa'],
  ['esenler', 'Esenler', 'merkez', 'avrupa'], ['zeytinburnu', 'Zeytinburnu', 'merkez', 'avrupa'], ['bakirkoy', 'Bakırköy', 'kordon', 'avrupa'],
  ['yesilkoy', 'Yeşilköy', 'yamaclar', 'avrupa'], ['kemerburgaz', 'Kemerburgaz', 'yamaclar', 'avrupa'],
  ['umraniye', 'Ümraniye', 'merkez', 'anadolu'], ['dudullu', 'Dudullu', 'sanayi', 'anadolu'], ['atasehir', 'Ataşehir', 'merkez', 'anadolu'],
  ['maltepe', 'Maltepe', 'kordon', 'anadolu'], ['kartal', 'Kartal', 'merkez', 'anadolu'], ['cekmekoy', 'Çekmeköy', 'yamaclar', 'anadolu'],
  ['askeri', 'Poyraz Askeri Bölgesi', 'yamaclar', 'anadolu'],
  // the fourth enlargement (square map): the northern Boğaz up to the Black Sea, the Marmara with Büyükada, Pendik / Tuzla
  ['tarabya', 'Tarabya', 'yamaclar', 'avrupa'], ['buyukdere', 'Büyükdere', 'eski_carsi', 'avrupa'], ['rumelikavagi', 'Rumeli Kavağı', 'yamaclar', 'avrupa'],
  ['belgrad', 'Belgrad Ormanı', 'yamaclar', 'avrupa'], ['kilyos', 'Kilyos', 'yamaclar', 'avrupa'],
  ['beykoz', 'Beykoz', 'kordon', 'anadolu'], ['anadolukavagi', 'Anadolu Kavağı', 'yamaclar', 'anadolu'], ['polonezkoy', 'Polonezköy', 'yamaclar', 'anadolu'],
  ['riva', 'Riva', 'yamaclar', 'anadolu'], ['pendik', 'Pendik', 'merkez', 'anadolu'], ['tuzla', 'Tuzla', 'sanayi', 'anadolu'], ['buyukada', 'Büyükada', 'kordon', 'anadolu'],
];
/** key → frozen { id (TYPE), key, name, type, side } — districtAt returns these shared objects. */
export const DISTRICTS = Object.freeze(Object.fromEntries(DLIST.map(([key, name, type, side]) => [key, Object.freeze({ id: type, key, name, type, side })])));
export const DISTRICT_LIST = Object.freeze(DLIST.map(([key, name, type, side]) => Object.freeze({ id: key, name, type, side })));

/** Haliç centre-line z at x (the boundary between Beyoğlu and the historic peninsula). */
function halicZ(x) {
  const P = HALIC.pts;
  if (x >= P[0][0]) return P[0][1];
  for (let i = 1; i < P.length; i++) if (x >= P[i][0]) { const t = (x - P[i - 1][0]) / (P[i][0] - P[i - 1][0]); return P[i - 1][1] + (P[i][1] - P[i - 1][1]) * t; }
  return x > -800 ? P[P.length - 1][1] : 150;
}
/** District of any world position (always one of DISTRICTS; the water belongs to the nearer side). */
export function districtAt(x, z) {
  const D = DISTRICTS;
  if (!(x === x) || !(z === z)) return D.besiktas;
  if (z < -1400) {                                   // 4th enlargement: the northern Boğaz and the Black Sea coast
    const zc = z < -3300 ? -3300 : z, ex = euroX(zc), ax = coastX(zc);
    if (x < (ex + ax) * 0.5) {
      if (x > ex - 300 && x > -1450) return z > -2300 ? D.tarabya : z > -2950 ? D.buyukdere : D.rumelikavagi;
      return z < blackZ(x) + 320 ? D.kilyos : D.belgrad;
    }
    if (x < ax + 320 && x < 1500) return z > -2450 ? D.beykoz : D.anadolukavagi;
    return z < blackZ(x) + 320 ? D.riva : D.polonezkoy;
  }
  if (z > 1000) {                                    // 4th enlargement: Büyükada, Pendik / Tuzla
    if (x > 1300 && x < 2600 && buyukadaSdf(x, z) < 150) return D.buyukada;
    if (x > 2600) return z < 2050 ? D.pendik : D.tuzla;
  }
  if (x < -1450) {                                   // western outskirts
    if (z < -1180) return D.kemerburgaz;
    if (z < -440) return x < -2450 ? D.bayrampasa : D.kagithane;
    if (z < 80) return x < -2450 ? D.esenler : D.eyup;
    if (x < -2090) return D.yesilkoy;
    return z < 380 ? D.zeytinburnu : D.bakirkoy;
  }
  if (x > 1400 || (x > 1215 && z > -30 && z < 790)) {   // eastern outskirts (+ the strip east of Libadiye Caddesi)
    if (z < -440) return x >= 2450 && z >= -1180 ? D.askeri : D.cekmekoy;
    if (z < 300) return x < 2450 ? D.umraniye : D.dudullu;
    if (x < 2450) return z < 700 ? D.atasehir : D.maltepe;
    return D.kartal;
  }
  const zc = z < -1400 ? -1400 : z > 840 ? 840 : z;
  if (x < (euroX(zc) + coastX(zc)) * 0.5) {
    if (z > 760 && adalarSdf(x, z) < 90) return D.adalar;
    if (z < -800 || (x < -1120 && z < -440)) return D.sariyer;
    if (x < -1120) return D.yenikapi;
    if (z < -470) return x < -600 ? D.levent : D.bebek;
    if (z > halicZ(x)) return x < -620 ? D.fatih : D.sultanahmet;
    if (x < -880) return D.sisli;
    if (z < -60) return x > -430 && z < -300 ? D.ortakoy : D.besiktas;
    return x < -560 && z > -10 ? D.kasimpasa : D.beyoglu;
  }
  if (x > 1215 && z < 790) return D.camlica;
  if (z < -800) return D.kandilli;
  if (z < -470) return D.beylerbeyi;
  if (z > 790 || (z > 735 && x > 600)) return x < 760 ? D.fenerbahce : D.bostanci;
  if (z < 172) return x < 636 ? D.uskudar : D.altunizade;
  if (z < 444) return x < 636 ? D.haydarpasa : D.hasanpasa;
  if (x > 822) return z < 590 ? D.hasanpasa : D.moda;
  return (z > 590 && x < 560) || z > 700 ? D.moda : D.kadikoy;
}

/** Bounds of the playable rectangle (invisible walls). */
export const BOUNDS = Object.freeze({ minX: -3800, maxX: 3350, minZ: -3960, maxZ: 3190 });
const BUILD_MIN_X = BOUNDS.minX + 12, BUILD_MAX_X = BOUNDS.maxX - 12, BUILD_MIN_Z = BOUNDS.minZ + 12, BUILD_MAX_Z = BOUNDS.maxZ - 12;

/** Minimum distance of a building from the waterline (promenades stay open, yalı shores may be built up). */
export function shoreClear(x, z) {
  if (z > 1000 && x > 1300 && x < 2600) return 12;              // Büyükada köşks by the water
  const zc = Math.max(-3300, Math.min(840, z));
  const asia = x > (euroX(zc) + coastX(zc)) * 0.5;
  if (asia) {
    if (z < -470) return 5;                                    // Beylerbeyi / Kandilli yalıları
    if (z > PORT_Z0_ && z < 444) return 6;                     // Haydarpaşa quays
    return KORDON_OFFSET - 10;                                 // Üsküdar / Kadıköy / Moda promenade
  }
  if (x > -900 && x < 60 && z > -80 && z < 360 && halicDist(x, z) < 140) return 10;             // Haliç shipyards / Eminönü
  return EURO_OFFSET - 10;
}
const PORT_Z0_ = 172;
function halicDist(x, z) {
  const P = HALIC.pts; let best = Infinity;
  for (let i = 0; i < P.length - 1; i++) {
    const ax = P[i][0], az = P[i][1], dx = P[i + 1][0] - ax, dz = P[i + 1][1] - az, l2 = dx * dx + dz * dz;
    let t = ((x - ax) * dx + (z - az) * dz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
    best = Math.min(best, Math.hypot(ax + dx * t - x, az + dz * t - z));
  }
  return best;
}

/** Rect on a pier axis: starts at point p, runs along unit n; covers s0..s1 along n, `w` wide. */
function axisRect(p, n, s0, s1, w) {
  const s = (s0 + s1) * 0.5;
  return { x: p[0] + n[0] * s, z: p[1] + n[1] * s, w, d: s1 - s0, yaw: Math.atan2(n[0], n[1]) };
}

/** z-range of open water along x = const between z0 and z1 (for the low bridges). */
function waterSpanZ(x, z0, z1) {
  let a = null, b = null;
  for (let z = z0; z <= z1; z += 1) if (groundAt(x, z) < SEA_LEVEL) { if (a === null) a = z; b = z; }
  return [a, b];
}
function waterSpanX(z, x0, x1) {
  let a = null, b = null;
  for (let x = x0; x <= x1; x += 1) if (groundAt(x, z) < SEA_LEVEL) { if (a === null) a = x; b = x; }
  return [a, b];
}

/** Decks: flat platforms at y = 0 over the water (heightAt returns 0 on them). */
export function authorDecks() {
  const D = (id, type, name, r) => ({ id, type, name, x: round2(r.x), z: round2(r.z), w: round2(r.w), d: round2(r.d), yaw: Math.round(r.yaw * 10000) / 10000 });
  const out = [];
  const [g0, g1] = waterSpanZ(GALATA_BRIDGE_X, 60, 320);
  out.push(D('galata_bridge', 'bridge', 'Galata Köprüsü', { x: GALATA_BRIDGE_X, z: (g0 + g1) / 2, w: 22, d: g1 - g0 + 24, yaw: 0 }));
  const [k0, k1] = waterSpanZ(BUYUKADA.x, 880, 1400);
  out.push(D('buyukada_bridge', 'bridge', 'Büyükada Köprüsü', { x: BUYUKADA.x, z: (k0 + k1) / 2, w: 22, d: k1 - k0 + 24, yaw: 0 }));
  const [c0, c1] = waterSpanX(CAUSEWAY_Z, ISLAND.x + 4, coastX(CAUSEWAY_Z) + 20);
  out.push(D('causeway', 'bridge', 'Kız Kulesi Yolu', { x: (c0 + c1) / 2, z: CAUSEWAY_Z, w: c1 - c0 + 10, d: 15, yaw: 0 }));
  // Kız Kulesi landing jetty (north side of the islet: boats moor here, the Üsküdar shuttle launch lands at its head)
  out.push(D('jetty_kizkulesi', 'jetty', 'Kız Kulesi İskelesi', { x: ISLAND.x, z: ISLAND.z - 29, w: 4, d: 26, yaw: 0 }));
  for (const [key, p] of Object.entries(PIERS)) {
    const s0 = p.inland - 18, id = key === 'uskudar' ? 'ferry' : key;
    out.push(D(`${id}_pier`, 'pier', p.name, axisRect(p.base, p.n, s0, p.inland + 118, key === 'uskudar' ? 18 : 12)));
    out.push(D(`${id}_head`, 'pier', p.name, axisRect(p.base, p.n, p.inland + 102, p.inland + 136, key === 'uskudar' ? 46 : 36)));
  }
  out.push(D('jetty_1', 'jetty', 'Kalamış Marina', { x: 378, z: 742, w: 68, d: 5, yaw: 0 }));
  out.push(D('jetty_2', 'jetty', 'Kalamış Marina', { x: 418, z: 776, w: 76, d: 5, yaw: 0 }));
  return out;
}

/** Shore strip polygon between `in0` and `in1` metres inland of a bank (side 'an' | 'eu'), z0 → z1. */
function stripPoly(side, z0, z1, in0, in1) {
  const X = side === 'an' ? inlandX : euroInlandX, pts = [];
  for (let z = z0; z <= z1 + 1e-6; z += 20) pts.push([round2(X(z, in0)), z]);
  for (let z = z1; z >= z0 - 1e-6; z -= 20) pts.push([round2(X(z, in1)), z]);
  return pts;
}
/** Promenade runs: [side, z0, z1, width]. */
export const PROMENADES = Object.freeze([['an', -380, 150, KORDON_OFFSET - 12.6], ['an', 456, 690, KORDON_OFFSET - 12.6], ['eu', -780, -540, EURO_OFFSET - 12.6], ['eu', -350, 60, EURO_OFFSET - 12.6], ['eu', 300, 460, EURO_OFFSET - 12.6]]);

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
  PROMENADES.forEach(([side, z0, z1, w], i) => {
    const beach = side === 'an' && z1 > BEACH_Z0;
    add(i ? `promenade_${i + 1}` : 'promenade', 'promenade', side === 'an' ? (z0 < 0 ? 'Üsküdar Sahili' : 'Moda Sahili') : (z0 < -500 ? 'Bebek Sahili' : z0 < 0 ? 'Beşiktaş Sahili' : 'Sarayburnu Sahili'),
      'sidewalk', 'poly', poly(stripPoly(side, z0, z1, beach ? 0 : 0, w)), false);
  });
  add('beach', 'beach', 'Moda Plajı', 'sand', 'poly', poly(stripPoly('an', BEACH_Z0, BEACH_Z1, 0, BEACH_WIDTH)), false);
  const isl = [];
  for (let i = 0; i < 20; i++) { const a = (i / 20) * Math.PI * 2; isl.push([round2(ISLAND.x + Math.cos(a) * ISLAND.rx), round2(ISLAND.z + Math.sin(a) * ISLAND.rz)]); }
  add('island', 'island', 'Kız Kulesi Adacığı', 'sidewalk', 'poly', poly(isl), false);
  // squares, courtyards, parks
  const sq = (s) => rect(s.x, s.z, s.w, s.d);
  add('plaza_ortakoy', 'plaza', ORTAKOY_PLAZA.name, 'sidewalk', 'rect', sq(ORTAKOY_PLAZA));
  add('plaza_saat', 'plaza', CLOCK_SQUARE.name, 'sidewalk', 'rect', sq(CLOCK_SQUARE));
  add('plaza_galata', 'plaza', 'Galata Meydanı', 'sidewalk', 'circle', { x: GALATA.x, z: GALATA.z, radius: 20 });
  for (const m of MOSQUES) {
    const rot = Math.abs(Math.sin(m.yaw)) > 0.5;
    if (m.id === 'ortakoy') continue;
    add(`court_${m.id}`, 'plaza', `${m.name} Avlusu`, 'sidewalk', 'rect', rect(m.x, m.z, rot ? m.court[1] : m.court[0], rot ? m.court[0] : m.court[1]));
  }
  add('plaza_bazaar', 'plaza', BAZAAR.name, 'sidewalk', 'rect', sq(BAZAAR));
  add('plaza_uskudar', 'plaza', 'Üsküdar Meydanı', 'sidewalk', 'rect', rect(330, -212, 56, 20));
  add('park_gulhane', 'park', 'Gülhane Parkı', 'grass', 'rect', rect(-248, 410, 70, 60));
  add('park_yildiz', 'park', 'Yıldız Parkı', 'grass', 'rect', rect(-440, -255, 60, 70));
  add('park_macka', 'park', 'Maçka Parkı', 'grass', 'rect', rect(-760, -160, 60, 60));
  add('park_moda', 'park', 'Moda Parkı', 'grass', 'rect', rect(inlandX(655, 130), 655, 56, 44));
  add('park_fethipasa', 'park', 'Fethi Paşa Korusu', 'grass', 'rect', rect(490, -360, 70, 40));
  add('park_levent', 'park', 'Levent Parkı', 'grass', 'rect', rect(-680, -680, 60, 70));
  add('roundabout', 'park', ROUNDABOUT.name, 'grass', 'circle', { x: ROUNDABOUT.x, z: ROUNDABOUT.z, radius: ROUNDABOUT.radius - 5 });
  // Haydarpaşa port
  add('quay_port', 'quay', 'Haydarpaşa Rıhtımı', 'asphalt', 'rect', rect(336, 302, 36, 268));
  add('yard_a', 'container_yard', 'Konteyner Sahası A', 'asphalt', 'rect', rect(500, 238, 236, 84));
  add('yard_b', 'container_yard', 'Konteyner Sahası B', 'asphalt', 'rect', rect(500, 342, 236, 64));
  add('lot_port', 'truck_park', 'Tır Parkı', 'asphalt', 'rect', rect(500, 414, 236, 38));
  // lots
  add('lot_levent', 'parking', 'Levent Otoparkı', 'asphalt', 'rect', rect(-1000, -680, 56, 64));
  add('lot_besiktas', 'parking', 'Beşiktaş Otoparkı', 'asphalt', 'rect', rect(-600, -160, 56, 60));
  add('lot_stadium', 'parking', 'Stadyum Otoparkı', 'asphalt', 'rect', rect(1046, 655, 60, 90));
  add('stadium', 'stadium', 'Kadıköy Stadyumu', 'sidewalk', 'rect', rect(930, 655, 142, 112));
  // industry
  add('scrapyard', 'scrapyard', 'Hurdalık', 'dirt', 'rect', rect(950, 300, 150, 70));
  add('tank_farm', 'tank_farm', 'Gazhane Tankları', 'dirt', 'rect', rect(950, 400, 150, 76));
  add('quay_marina', 'quay', 'Kalamış Marina', 'sidewalk', 'rect', rect(486, 788, 44, 20));
  // Beylerbeyi
  add('estate', 'garden', 'Baron Yalısı', 'grass', 'rect', rect(inlandX(-650, 28), -650, 40, 60));
  add('viewpoint', 'plaza', 'Boğaz Seyir Terası', 'sidewalk', 'circle', { x: 1010, z: 752, radius: 0 });
  out[out.length - 1].x = 1012; out[out.length - 1].z = -756; out[out.length - 1].radius = 12;
  // ---- the enlarged map: open ground first (cheap on phones): woods, parks, squares, lots
  // 'woods' = scenery forest (reserved: no buildings; propPlace scatters sparse trees, no paths); district ground is grass.
  add('woods_belgrad', 'woods', 'Belgrad Ormanı', 'grass', 'rect', rect(-1130, -1300, 560, 150));
  add('woods_emirgan', 'woods', 'Emirgan Korusu', 'grass', 'rect', rect(-560, -960, 300, 120));
  add('woods_maslak', 'woods', 'Maslak Korusu', 'grass', 'rect', rect(-1340, -800, 150, 520));
  add('woods_beykoz', 'woods', 'Beykoz Korusu', 'grass', 'rect', rect(1000, -1340, 300, 80));
  add('woods_kandilli', 'woods', 'Kandilli Korusu', 'grass', 'rect', rect(560, -950, 380, 140));
  add('woods_camlica', 'woods', 'Çamlıca Korusu', 'grass', 'rect', rect(1312, -560, 150, 380));
  for (const a of ADALAR) add(`woods_${a.id}`, 'woods', a.name, 'grass', 'circle', { x: a.x, z: a.z, radius: a.r - 12 }, false);    // island köşks stand among the trees
  add('park_rumelihisari', 'park', 'Rumeli Hisarı Parkı', 'grass', 'rect', rect(RUMELI_HISARI.x - 6, RUMELI_HISARI.z + RUMELI_HISARI.d / 2 + 26, 70, 36));
  add('park_fenerbahce', 'park', 'Fenerbahçe Parkı', 'grass', 'rect', rect(576, 998, 54, 40));
  add('park_caddebostan', 'park', 'Caddebostan Sahil Parkı', 'grass', 'rect', rect(860, 940, 120, 26));
  add('park_bostanci', 'park', 'Bostancı Sahil Parkı', 'grass', 'rect', rect(1120, 952, 110, 24));
  add('park_camlica', 'park', 'Çamlıca Tepesi', 'grass', 'rect', rect(1290, -215, 50, 80));
  add('plaza_yenikapi', 'plaza', 'Yenikapı Meydanı', 'sidewalk', 'rect', rect(-1340, 560, 130, 70));
  add('lot_yenikapi', 'parking', 'Yenikapı Otoparkı', 'asphalt', 'rect', rect(-1180, 568, 70, 56));
  add('lot_sariyer', 'parking', 'Sarıyer Otoparkı', 'asphalt', 'rect', rect(-560, -1250, 60, 50));
  add('lot_bostanci', 'parking', 'Bostancı Otoparkı', 'asphalt', 'rect', rect(1290, 870, 56, 50));
  add('viewpoint_hisar', 'plaza', 'Hisar Seyir Terası', 'sidewalk', 'circle', { x: round2(euroInlandX(-960, 14)), z: -960, radius: 9 });
  // ---- the third enlargement: Lodos Havalimanı (pads first: areaSurfaceAt returns the first match), Poyraz Askeri Bölgesi, woods
  const A = AIRPORT, rw = A.runway, tw = A.taxiway;
  add('airport_runway', 'runway', `${A.name} Pisti`, 'asphalt', 'rect', rect((rw.ax + rw.bx) / 2, rw.az, rw.bx - rw.ax, rw.width));
  add('airport_taxiway', 'taxiway', 'Taksi Yolu', 'asphalt', 'rect', rect((tw.x0 + tw.x1) / 2, tw.z, tw.x1 - tw.x0 + tw.width, tw.width));
  tw.links.forEach((x, i) => add(`airport_taxiway_${i + 2}`, 'taxiway', 'Taksi Yolu', 'asphalt', 'rect', rect(x, (tw.z + rw.az) / 2, tw.width, rw.az - tw.z)));
  add('airport_apron', 'apron', 'Apron', 'asphalt', 'rect', rect(A.apron.x, A.apron.z, A.apron.w, A.apron.d));
  { const f = A.fence; add('airport_airfield', 'airfield', A.name, 'grass', 'rect', rect((f[0][0] + f[1][0]) / 2, (f[0][1] + f[2][1]) / 2, f[1][0] - f[0][0], f[2][1] - f[0][1])); }
  add('lot_airport', 'parking', 'Havalimanı Otoparkı', 'asphalt', 'rect', rect(A.carPark.x, A.carPark.z, A.carPark.w, A.carPark.d));
  const M = MILITARY;
  add('military_helipad', 'helipad', 'Helikopter Pisti', 'sidewalk', 'circle', { x: M.helipad.x, z: M.helipad.z, radius: M.helipad.radius });
  add('military_motor_pool', 'motor_pool', 'Motorlu Araç Parkı', 'asphalt', 'rect', rect(M.motorPool.x, M.motorPool.z, M.motorPool.w, M.motorPool.d));
  add('military_range', 'firing_range', 'Atış Poligonu', 'dirt', 'rect', rect(M.range.x, M.range.z, M.range.w, M.range.d));
  add('military_parade', 'parade_ground', 'Tören Alanı', 'sidewalk', 'rect', rect(M.parade.x, M.parade.z, M.parade.w, M.parade.d));
  add('military_poyraz', 'military', M.name, 'grass', 'poly', poly(M.polygon.map((p) => [p[0], p[1]])));
  add('woods_kemerburgaz', 'woods', 'Kemerburgaz Korusu', 'grass', 'rect', rect(-3475, -1290, 590, 190));
  add('woods_belgrad_2', 'woods', 'Belgrad Ormanı', 'grass', 'rect', rect(-1650, -1295, 350, 180));
  add('woods_alemdag', 'woods', 'Alemdağ Korusu', 'grass', 'rect', rect(1625, -1295, 410, 180));
  add('woods_riva', 'woods', 'Riva Korusu', 'grass', 'rect', rect(2900, -1295, 860, 180));
  // ---- the fourth enlargement: forests of the northern Boğaz, the Kilyos / Riva beaches, Büyükada, the Tuzla shipyard
  add('woods_belgrad_3', 'woods', 'Belgrad Ormanı', 'grass', 'rect', rect(-3000, -2100, 1400, 900));
  add('woods_belgrad_4', 'woods', 'Belgrad Ormanı', 'grass', 'rect', rect(-1650, -1850, 700, 600));
  add('woods_kilyos', 'woods', 'Kilyos Korusu', 'grass', 'rect', rect(-1900, -2900, 900, 500));
  add('woods_beykoz_2', 'woods', 'Beykoz Korusu', 'grass', 'rect', rect(1150, -1800, 300, 500));
  add('woods_polonezkoy', 'woods', 'Polonezköy Korusu', 'grass', 'rect', rect(1700, -1900, 800, 600));
  add('woods_riva_2', 'woods', 'Riva Ormanı', 'grass', 'rect', rect(2800, -2300, 900, 1200));
  add('woods_buyukada', 'woods', 'Büyükada Çamlığı', 'grass', 'circle', { x: BUYUKADA.x, z: BUYUKADA.z, radius: 115 });
  add('beach_kilyos', 'beach', 'Kilyos Plajı', 'sand', 'rect', rect(-3200, -3425, 240, 30));
  add('beach_riva', 'beach', 'Riva Plajı', 'sand', 'rect', rect(1800, -3300, 240, 30));
  add('lot_kilyos', 'parking', 'Kilyos Otoparkı', 'asphalt', 'rect', rect(-3200, -3360, 60, 40));
  add('quay_tuzla', 'quay', 'Tuzla Tersanesi', 'sidewalk', 'rect', rect(2738, 2800, 22, 160));
  for (const a of out) { for (const k of ['x', 'z', 'yaw']) if (a[k] !== undefined) a[k] = Math.round(a[k] * 1000) / 1000; }
  return out;
}

/**
 * Landmarks: { id, type, name, x, z, yaw, size (height, m), radius (footprint clearance, m), w?, d?, y? (base height),
 * minarets?, dome? }. Types: mosque, galata_tower, maiden_tower, bridge_tower, tv_tower, lighthouse, clock_tower, crane,
 * oil_tank, stadium, fountain, gate, billboard, bazaar.
 */
export function authorLandmarks(decks, bounds = BOUNDS) {
  const out = [];
  const L = (type, name, x, z, yaw, size, radius, extra) => { out.push({ id: `${type}_${out.filter((l) => l.type === type).length + 1}`, type, name, x: round2(x), z: round2(z), yaw: Math.round(yaw * 1000) / 1000, size, radius, ...extra }); };
  for (const m of MOSQUES) {
    const rot = Math.abs(Math.sin(m.yaw)) > 0.5;
    L('mosque', m.name, m.x, m.z, m.yaw, Math.round(m.dome * (m.minarets >= 4 ? 4.1 : 3.4) + 8), m.dome * 1.6 + 4, { minarets: m.minarets, dome: m.dome, key: m.id, court: m.court.slice(), w: rot ? m.court[1] : m.court[0], d: rot ? m.court[0] : m.court[1] });
  }
  L('galata_tower', GALATA.name, GALATA.x, GALATA.z, 0, 63, 9);
  L('maiden_tower', 'Kız Kulesi', KIZ_KULESI.x - 6, KIZ_KULESI.z, -Math.PI / 2, 27, 12);
  for (const B of BRIDGES) {
    for (const x of [B.towerW, B.towerE]) L('bridge_tower', `${B.name} Kulesi`, x, B.z, Math.PI / 2, B.towerHeight, 24, { bridge: B.id });
    for (const x of [B.anchorW, B.anchorE]) L('bridge_anchor', `${B.name} Ankrajı`, x, B.z, Math.PI / 2, 11, 32, { bridge: B.id });
  }
  L('tv_tower', 'Çamlıca Kulesi', 1290, -238, 0, 220, 14, { y: 0 });      // on the Çamlıca hill (inside the enlarged map)
  L('fortress', RUMELI_HISARI.name, RUMELI_HISARI.x, RUMELI_HISARI.z, Math.PI / 2, 30, RUMELI_HISARI.radius, { key: 'rumeli', w: RUMELI_HISARI.w, d: RUMELI_HISARI.d });
  L('fortress', ANADOLU_HISARI.name, ANADOLU_HISARI.x, ANADOLU_HISARI.z, -Math.PI / 2, 22, ANADOLU_HISARI.radius, { key: 'anadolu', w: ANADOLU_HISARI.w, d: ANADOLU_HISARI.d });
  L('lighthouse', FENER_SITE.name, FENER_SITE.x, FENER_SITE.z, -Math.PI / 4, 32, 6);
  L('lighthouse', LIGHTHOUSE_SITE.name, LIGHTHOUSE_SITE.x, LIGHTHOUSE_SITE.z, Math.PI, 32, 6);
  L('clock_tower', 'Dolmabahçe Saat Kulesi', CLOCK_SQUARE.x, CLOCK_SQUARE.z, -Math.PI / 2, 28, 4);
  for (const z of [215, 285, 355, 420]) L('crane', 'Rıhtım Vinci', 336, z, Math.PI / 2, 55, 14);
  for (const [x, z] of [[905, 400], [990, 400]]) L('oil_tank', 'Gazhane Tankı', x, z, 0, 16, 13);
  L('stadium', 'Kadıköy Stadyumu', 930, 655, 0, 28, 72, { w: 130, d: 100 });
  L('fountain', 'Altıyol Çeşmesi', ROUNDABOUT.x, ROUNDABOUT.z, 0, 6, 8);
  L('fountain', 'Alman Çeşmesi', -300, 418, 0, 5, 6);
  L('gate', 'Liman Kapısı', 606, 300, Math.PI / 2, 8, 2);
  L('bazaar', BAZAAR.name, BAZAAR.x, BAZAAR.z, 0, 12, 34, { w: BAZAAR.w - 12, d: BAZAAR.d - 12 });
  for (const [x, z, yaw] of [[-866, -300, Math.PI / 2], [806, -260, -Math.PI / 2], [-866, 250, Math.PI / 2], [834, 120, -Math.PI / 2]]) L('billboard', 'Reklam Panosu', x, z, yaw, 14, 3);
  // the third enlargement
  L('control_tower', `${AIRPORT.name} Kulesi`, AIRPORT.tower.x, AIRPORT.tower.z, Math.PI, AIRPORT.tower.height, AIRPORT.tower.radius);
  L('gate', AIRPORT.gate.name, AIRPORT.gate.x, AIRPORT.gate.z, 0, 8, 2, { sign: 'airport' });
  L('gate', `${MILITARY.name} Kapısı`, MILITARY.gate.x, MILITARY.gate.z, MILITARY.gate.yaw, 8, 2, { sign: 'military' });
  // the fourth enlargement: the two lighthouses at the Black Sea mouth of the Boğaz, the Tuzla shipyard cranes
  L('lighthouse', 'Rumeli Feneri', CAPES.euro[0] - 12, CAPES.euro[1] + 12, Math.PI / 4, 30, 6);
  L('lighthouse', 'Anadolu Feneri', CAPES.anat[0] + 12, CAPES.anat[1] + 12, -Math.PI / 4, 28, 6);
  for (const z of [2760, 2840]) L('crane', 'Tersane Vinci', 2735, z, Math.PI / 2, 50, 14);
  for (const [x, z] of watchtowerSites()) L('watchtower', 'Gözetleme Kulesi', x, z, Math.atan2(MILITARY_C[0] - x, MILITARY_C[1] - z) + Math.PI, 12, 4);
  return out;
}

/** Centroid of the military fence polygon. */
const MILITARY_C = (() => { let x = 0, z = 0; for (const p of MILITARY.polygon) { x += p[0]; z += p[1]; } return [x / MILITARY.polygon.length, z / MILITARY.polygon.length]; })();
/** Watchtowers: every fence corner (8 m inside) + both sides of the gate. */
export function watchtowerSites() {
  const out = MILITARY.polygon.map(([x, z]) => { const dx = MILITARY_C[0] - x, dz = MILITARY_C[1] - z, l = Math.hypot(dx, dz); return [round2(x + (dx / l) * 9), round2(z + (dz / l) * 9)]; });
  out.push([MILITARY.gate.x + 14, MILITARY.gate.z - 30], [MILITARY.gate.x + 14, MILITARY.gate.z + 30]);
  return out;
}

// ---------------------------------------------------------------------------------------------- buildings

const H = Math.PI / 2;
const AUTHORED = [
  // name (POI), style, roof, x, z, w, d, yaw, height, floors
  ['hospital', 'civic', 'flat', -600, -252, 56, 32, 0, 24, 6],
  ['police_station', 'civic', 'flat', -760, -257, 46, 30, 0, 16, 4],
  ['garage', 'workshop', 'gable', -668, 21, 28, 20, Math.PI, 7, 1],
  ['respray', 'workshop', 'flat', 861, 300, 36, 22, Math.PI, 6.5, 1],
  ['warehouse_13', 'warehouse', 'gable', 568, 412, 88, 38, Math.PI, 12, 1],
  ['marina_workshop', 'workshop', 'gable', 600, 750, 20, 30, -H, 8, 1],
  ['baron_villa', 'villa', 'hip', 236, -650, 32, 20, H, 11, 3],
  ['hospital_2', 'civic', 'flat', 770, 589, 62, 28, Math.PI, 22, 5],
  ['hospital_3', 'civic', 'flat', -852, -1000, 50, 30, -H, 18, 5],
  ['police_station_2', 'civic', 'flat', 792, -960, 46, 30, H, 14, 4],
  // Lodos Havalimanı: terminal (front = the landside road), three hangars facing the taxiway
  ['airport_terminal', 'civic', 'flat', AIRPORT.terminal.x, AIRPORT.terminal.z, AIRPORT.terminal.w, AIRPORT.terminal.d, Math.PI, AIRPORT.terminal.height, 4],
  [null, 'warehouse', 'gable', AIRPORT.hangars[0].x, AIRPORT.hangars[0].z, AIRPORT.hangars[0].w, AIRPORT.hangars[0].d, 0, AIRPORT.hangars[0].height, 1],
  ['airport_hangar', 'warehouse', 'gable', AIRPORT.hangars[1].x, AIRPORT.hangars[1].z, AIRPORT.hangars[1].w, AIRPORT.hangars[1].d, 0, AIRPORT.hangars[1].height, 1],
  [null, 'warehouse', 'gable', AIRPORT.hangars[2].x, AIRPORT.hangars[2].z, AIRPORT.hangars[2].w, AIRPORT.hangars[2].d, 0, AIRPORT.hangars[2].height, 1],
  // Poyraz Askeri Bölgesi: headquarters by the gate, barracks, mess hall, motor-pool shed, armoury, two helicopter hangars
  [null, 'civic', 'flat', 2735, -880, 44, 22, -H, 10.5, 3],
  [null, 'civic', 'hip', 2800, -1060, 70, 18, 0, 7.2, 2], [null, 'civic', 'hip', 2900, -1060, 70, 18, 0, 7.2, 2],
  [null, 'civic', 'hip', 2800, -990, 70, 18, 0, 7.2, 2], [null, 'civic', 'hip', 2900, -990, 70, 18, 0, 7.2, 2],
  [null, 'civic', 'flat', 2860, -900, 44, 22, 0, 6, 1],
  [null, 'warehouse', 'flat', 3060, -1100, 110, 16, 0, 7, 1],
  [null, 'workshop', 'flat', 3200, -1060, 30, 20, 0, 6, 1],
  [null, 'warehouse', 'gable', 3240, -960, 56, 44, -H, 14, 1], [null, 'warehouse', 'gable', 3240, -880, 56, 44, -H, 14, 1],
];
/** Island houses (köşk) on the Adalar: [x, z, w, d, yaw, floors] — no roads reach them. */
const ISLAND_HOUSES = [
  [-1142, 921, 14, 11, 0.4, 2], [-1117, 943, 13, 10, 2.2, 2],
  [-800, 920, 18, 13, 0.2, 3], [-750, 980, 16, 12, 2.9, 2], [-810, 990, 14, 11, -2.0, 2], [-772, 934, 20, 15, 1.1, 3],
  [-400, 975, 18, 13, 0.6, 2], [-350, 1015, 15, 12, 2.6, 2], [-392, 1022, 14, 11, -1.9, 2],
];

const CAP = {
  kagithane: 85, bayrampasa: 55, eyup: 75, esenler: 75, zeytinburnu: 75, bakirkoy: 50, yesilkoy: 14, kemerburgaz: 22,
  umraniye: 90, dudullu: 55, atasehir: 70, maltepe: 45, kartal: 70, cekmekoy: 26, askeri: 0,
  tarabya: 40, buyukdere: 60, rumelikavagi: 18, belgrad: 18, kilyos: 26, beykoz: 50, anadolukavagi: 16, polonezkoy: 16, riva: 20, pendik: 80, tuzla: 45, buyukada: 26,
  sariyer: 24, kandilli: 20, camlica: 14, yenikapi: 26, fenerbahce: 14, bostanci: 34, adalar: 12, besiktas: 72, altunizade: 60, uskudar: 88, fatih: 80, sultanahmet: 56, beyoglu: 58, beylerbeyi: 48, bebek: 40, sisli: 34, levent: 56, kadikoy: 58, hasanpasa: 36, moda: 30, kasimpasa: 12, ortakoy: 12, haydarpasa: 8 };
const THIN = { beyoglu: 0.3, fatih: 0.3, sultanahmet: 0.3, uskudar: 0.3, kadikoy: 0.2, sisli: 0.3, besiktas: 0.3, altunizade: 0.3, bebek: 0.3 };
const YARD_CHANCE = { tarabya: 0.4, rumelikavagi: 0.4, belgrad: 0.6, kilyos: 0.4, anadolukavagi: 0.4, polonezkoy: 0.6, riva: 0.4, buyukada: 0.3, beykoz: 0.2, sariyer: 0.5, kandilli: 0.5, camlica: 0.6, yenikapi: 0.3, fenerbahce: 0.35, bostanci: 0.3, hasanpasa: 0.45, kasimpasa: 0.35, beylerbeyi: 0.4, haydarpasa: 0.2, sisli: 0.2, altunizade: 0.3, besiktas: 0.2 };

/** Districts whose frontage is spread evenly over the street length (outskirts with a small budget per km of street). */
const STRETCH = new Set(['tarabya', 'buyukdere', 'rumelikavagi', 'belgrad', 'kilyos', 'beykoz', 'anadolukavagi', 'polonezkoy', 'riva', 'pendik', 'tuzla', 'buyukada', 'kagithane', 'bayrampasa', 'eyup', 'esenler', 'zeytinburnu', 'bakirkoy', 'yesilkoy', 'umraniye', 'dudullu', 'atasehir', 'maltepe', 'kartal', 'yenikapi', 'altunizade', 'hasanpasa', 'sisli']);
/** Maximum depth (m) a generic building may grow back into its block. */
const DEEP = { apartment: 26, oldtown: 18, shop: 20, office: 32, hotel: 26, workshop: 30, warehouse: 44 };

function zoneOf(x, z) { return districtAt(x, z).key; }

/** Oriented rect (grown by `grow`) overlaps a polygon: a corner / the centre inside it, or a polygon vertex inside the rect. */
export function polyHitsRect(points, r, grow = 0) {
  if (pointInPoly(r.x, r.z, points)) return true;
  for (const [x, z] of rectCorners(r, grow)) if (pointInPoly(x, z, points)) return true;
  for (const [x, z] of points) if (pointInRect(x, z, r, grow)) return true;
  return false;
}

/** Size / spacing recipe for the next building of a zone (district key). */
function recipe(zone, rng, x, z, edge) {
  const R = (a, b) => rng.range(a, b);
  switch (zone) {
    case 'levent': {
      const dist = Math.hypot(x + 860, z + 650), f = Math.exp(-(dist / 260) * (dist / 260));
      if (rng.chance(0.45 + 0.5 * f)) {
        const h = Math.min(140, 40 + 100 * f * R(0.5, 1.05) + R(0, 14));
        return { style: 'tower', roof: 'flat', w: R(28, 38), d: R(24, 32), setback: R(4, 7), gap: R(10, 16), height: h, floors: Math.round(h / 3.7), clear: 3 };
      }
      const floors = rng.int(5, 11);
      return { style: 'office', roof: 'flat', w: R(28, 44), d: R(20, 30), setback: R(2.5, 5), gap: R(7, 13), height: floors * 3.6, floors, clear: 3 };
    }
    case 'atasehir': {                                  // Ataşehir: the Anatolian business towers around (1850, 500)
      const dist = Math.hypot(x - 1850, z - 500), f = Math.exp(-(dist / 300) * (dist / 300));
      if (rng.chance(0.2 + 0.55 * f)) {
        const h = Math.min(140, 40 + 90 * f * R(0.5, 1.05) + R(0, 12));
        return { style: 'tower', roof: 'flat', w: R(26, 36), d: R(24, 30), setback: R(4, 7), gap: R(10, 16), height: h, floors: Math.round(h / 3.7), clear: 3 };
      }
      const floors = rng.int(6, 13);
      return { style: 'apartment', roof: 'flat', w: R(24, 36), d: R(15, 20), setback: R(3, 5), gap: R(6, 11), height: floors * 3.1, floors, clear: 3 };
    }
    case 'kagithane': case 'esenler': case 'zeytinburnu': case 'umraniye': case 'kartal': case 'pendik': {   // outer residential: apartment blocks
      if (rng.chance(0.14)) { const floors = rng.int(4, 8); return { style: 'office', roof: 'flat', w: R(26, 38), d: R(18, 24), setback: R(3, 5), gap: R(8, 12), height: floors * 3.5, floors, clear: 3 }; }
      if (edge.rank >= 4 && rng.chance(0.3)) { const floors = rng.int(2, 3); return { style: 'shop', roof: 'flat', w: R(18, 28), d: R(13, 18), setback: R(1.5, 3), gap: R(3, 7), height: floors * 3.4, floors, clear: 2 }; }
      const floors = rng.int(5, 12);
      return { style: 'apartment', roof: rng.chance(0.8) ? 'flat' : 'hip', w: R(22, 34), d: R(14, 19), setback: R(2.5, 4.5), gap: R(5, 10), height: floors * 3.05, floors, clear: 3 };
    }
    case 'yesilkoy': {                                  // airport hotels / offices on the landside
      const floors = rng.int(5, 9);
      return { style: rng.chance(0.6) ? 'hotel' : 'office', roof: 'flat', w: R(30, 44), d: R(16, 22), setback: R(5, 8), gap: R(12, 20), height: floors * 3.3, floors, clear: 4 };
    }
    case 'sisli': case 'besiktas': case 'altunizade': case 'yenikapi': {
      if (rng.chance(zone === 'sisli' ? 0.25 : 0.12)) { const floors = rng.int(5, 9); return { style: 'office', roof: 'flat', w: R(24, 36), d: R(18, 24), setback: R(3, 5), gap: R(8, 14), height: floors * 3.5, floors, clear: 3 }; }
      const floors = rng.int(4, 8);
      return { style: 'apartment', roof: rng.chance(0.75) ? 'flat' : 'hip', w: R(18, 28), d: R(13, 18), setback: R(2.5, 4.5), gap: R(5, 11), height: floors * 3.1, floors, clear: 3 };
    }
    case 'kadikoy': {
      const main = edge.kind !== 'alley' && edge.rank >= 2;
      if (rng.chance(main ? 0.45 : 0.2)) { const floors = rng.int(2, 4); return { style: 'shop', roof: rng.chance(0.5) ? 'flat' : 'hip', w: R(14, 22), d: R(11, 15), setback: R(1, 2), gap: rng.chance(0.5) ? 0 : R(4, 9), height: floors * 3.3, floors, clear: 0 }; }
      const floors = rng.int(4, 7);
      return { style: 'apartment', roof: 'flat', w: R(16, 24), d: R(12, 16), setback: R(1.5, 3), gap: rng.chance(0.4) ? 0 : R(4, 8), height: floors * 3.1, floors, clear: 0 };
    }
    case 'beyoglu': case 'fatih': case 'sultanahmet': case 'uskudar': case 'eyup': case 'buyukdere': {
      const floors = rng.int(2, 4), main = edge.kind !== 'alley' && edge.sidewalk > 2;
      return { style: rng.chance(main ? 0.55 : 0.18) ? 'shop' : 'oldtown', roof: rng.chance(0.6) ? 'gable' : 'hip', w: R(16, 25), d: R(10, 13.5), setback: R(0.8, 1.4), gap: rng.chance(0.62) ? 0 : R(5, 12), height: floors * 3.2, floors, clear: 0 };
    }
    case 'bebek': case 'ortakoy': case 'moda': case 'fenerbahce': case 'bostanci': case 'bakirkoy': case 'maltepe': case 'beykoz': {
      const k = rng.next();
      if (k < 0.45) { const floors = rng.int(4, 8); return { style: 'hotel', roof: 'flat', w: R(26, 40), d: R(16, 22), setback: R(3, 6), gap: R(8, 14), height: floors * 3.3, floors, clear: 4 }; }
      if (k < 0.85) { const floors = rng.int(3, 6); return { style: 'apartment', roof: 'hip', w: R(16, 24), d: R(13, 17), setback: R(3, 5), gap: R(5, 10), height: floors * 3.1, floors, clear: 3 }; }
      const floors = rng.int(1, 2);
      return { style: 'shop', roof: 'hip', w: R(12, 18), d: R(10, 14), setback: R(2, 4), gap: R(5, 9), height: floors * 3.6, floors, clear: 3 };
    }
    case 'haydarpasa':
      return { style: 'warehouse', roof: 'gable', w: R(40, 60), d: R(24, 34), setback: R(5, 8), gap: R(8, 14), height: R(9, 13), floors: 1, clear: 4 };
    case 'kasimpasa': case 'hasanpasa': case 'bayrampasa': case 'dudullu': case 'tuzla': {
      const k = rng.next();
      if (k < 0.55) return { style: 'workshop', roof: rng.chance(0.5) ? 'flat' : 'gable', w: R(22, 34), d: R(16, 22), setback: R(3, 6), gap: R(12, 22), height: R(5, 8), floors: 1, clear: 2 };
      if (k < 0.85) return { style: 'warehouse', roof: 'gable', w: R(34, 50), d: R(20, 28), setback: R(4, 7), gap: R(14, 24), height: R(8, 12), floors: 1, clear: 3 };
      const floors = rng.int(3, 5);
      return { style: 'apartment', roof: 'flat', w: R(18, 26), d: R(13, 17), setback: R(3, 5), gap: R(9, 16), height: floors * 3.1, floors, clear: 3 };
    }
    default: { // beylerbeyi: villas and wooden yalı houses
      const floors = rng.int(2, 3);
      return { style: 'villa', roof: rng.chance(0.65) ? 'hip' : 'gable', w: R(12, 18), d: R(10, 14), setback: R(5, 9), gap: R(32, 52), height: floors * 3.2, floors, clear: 5 };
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

  // bounding radii of the reserved areas / decks (cheap prefilter)
  const reach = (a) => (a.shape === 'rect' ? Math.hypot(a.w, a.d) * 0.5 : a.shape === 'circle' ? a.radius : a.points.reduce((m, p) => Math.max(m, Math.hypot(p[0] - a.x, p[1] - a.z)), 0)) + 2;
  const resR = reserved.map(reach), deckR = decks.map((d) => Math.hypot(d.w, d.d) * 0.5 + 2);

  const free = (b, clear, authored, self = null) => {
    const ux = Math.cos(b.yaw), uz = -Math.sin(b.yaw), hx = b.w * 0.5, hz = b.d * 0.5, r = Math.hypot(hx, hz);
    // other buildings (the most common rejection)
    const g0x = Math.floor((b.x - r - 6) / CELL), g1x = Math.floor((b.x + r + 6) / CELL), g0z = Math.floor((b.z - r - 6) / CELL), g1z = Math.floor((b.z + r + 6) / CELL);
    for (let gz = g0z; gz <= g1z; gz++) for (let gx = g0x; gx <= g1x; gx++) {
      const list = hash.get(gx * 8192 + gz); if (!list) continue;
      for (let i = 0; i < list.length; i++) {
        const o = list[i];
        if (o === self) continue;
        const gap = Math.min(clear, o.clear);
        if (obbOverlap(b.x, b.z, ux, uz, hx, hz, o.x, o.z, Math.cos(o.yaw), -Math.sin(o.yaw), o.w * 0.5, o.d * 0.5, gap)) return false;
      }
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
    for (let i = 0; i < 4; i++) {
      const sx = i === 1 || i === 2 ? 1 : -1, sz = i >= 2 ? 1 : -1;
      const px = b.x + ux * hx * sx - uz * hz * sz, pz = b.z + uz * hx * sx + ux * hz * sz;
      if (px > BUILD_MAX_X || px < BUILD_MIN_X || pz > BUILD_MAX_Z || pz < BUILD_MIN_Z) return false;
    }
    if (!authored) for (let i = 0; i < reserved.length; i++) {
      const a = reserved[i], rr = resR[i] + r;
      if (Math.abs(a.x - b.x) > rr || Math.abs(a.z - b.z) > rr) continue;
      if (a.shape === 'rect') { if (obbOverlap(b.x, b.z, ux, uz, hx, hz, a.x, a.z, Math.cos(a.yaw), -Math.sin(a.yaw), a.w * 0.5, a.d * 0.5, 2)) return false; }
      else if (a.shape === 'poly') { if (polyHitsRect(a.points, b, 2)) return false; }
      else if (circleObbOverlap(a.x, a.z, a.radius + 2, b.x, b.z, ux, uz, hx, hz)) return false;
    }
    for (let i = 0; i < landmarks.length; i++) { const l = landmarks[i]; if (Math.abs(l.x - b.x) < l.radius + r + 2 && Math.abs(l.z - b.z) < l.radius + r + 2 && circleObbOverlap(l.x, l.z, l.radius + 2, b.x, b.z, ux, uz, hx, hz)) return false; }
    for (let i = 0; i < decks.length; i++) { const d = decks[i]; if (Math.abs(d.x - b.x) < deckR[i] + r && Math.abs(d.z - b.z) < deckR[i] + r && obbOverlap(b.x, b.z, ux, uz, hx, hz, d.x, d.z, Math.cos(d.yaw), -Math.sin(d.yaw), d.w * 0.5, d.d * 0.5, 2)) return false; }
    // the shore strip (offshore is a distance: deep inland the corners cannot reach it)
    const sc = shoreClear(b.x, b.z), uc = offshore(b.x, b.z);
    if (uc > -sc) return false;
    if (uc > -(r + 50 + 2)) {
      for (let i = 0; i < 4; i++) {
        const sx = i === 1 || i === 2 ? 1 : -1, sz = i >= 2 ? 1 : -1;
        const px = b.x + ux * hx * sx - uz * hz * sz, pz = b.z + uz * hx * sx + ux * hz * sz;
        if (offshore(px, pz) > -shoreClear(px, pz)) return false;      // promenades stay open, quays / yalı shores may be built up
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
    b.authored = true;
    if (!free(b, 2, true)) warnings.push(`authored building "${poi}" collides`);
    commit(b, 3);
  }
  for (const [x, z, w, d, yaw, floors] of ISLAND_HOUSES) {
    const b = make(x, z, w, d, yaw, floors * 3.3, floors, 'villa', 'hip', null);
    b.authored = true;
    if (free(b, 3, true)) commit(b, 3); else warnings.push(`island house at ${x},${z} collides`);
  }

  const zoneCount = new Map();
  const order = edges.filter((e) => e.kind !== 'expressway' && e.kind !== 'bridge' && !e.ring && e.name !== 'İskele Yolu')
    .sort((p, q) => q.rank - p.rank || p.id - q.id);
  // even spacing: where a district has far more frontage than its building budget, stretch the gaps uniformly
  // (instead of growing the first roads full and thinning at random); the vacant lots are filled later (layoutFill.js)
  const frontage = new Map(), pitch = new Map(), stretch = new Map();
  for (const e of order) {
    const half = e.width * 0.5 + e.sidewalk;
    for (let s = 10; s < e.length - 10; s += 20) for (const side of [1, -1]) {
      const z = zoneOf(e.ax + e.dirX * s - e.dirZ * side * (half + 16), e.az + e.dirZ * s + e.dirX * side * (half + 16));
      frontage.set(z, (frontage.get(z) || 0) + 20);
    }
  }
  { const prng = rng.fork(77);
    for (const [zone, len] of frontage) {
      let p = 0; for (let i = 0; i < 24; i++) { const q = recipe(zone, prng, 0, 0, order[0]); p += q.w + q.gap + (YARD_CHANCE[zone] || 0) * 36 + (THIN[zone] || 0) * 22; }
      p /= 24; pitch.set(zone, p);
      const cap = CAP[zone] ?? 60, expected = (len * 0.42) / p;
      stretch.set(zone, cap > 0 && STRETCH.has(zone) ? Math.min(6, Math.max(1, expected / (cap * 1.1))) : 1);
    } }
  for (const e of order) {
    const half = e.width * 0.5 + e.sidewalk;
    for (const side of [1, -1]) {
      const rx = -e.dirZ * side, rz = e.dirX * side;          // away from the road on this side
      let s = 5, tries = 0;
      while (s < e.length - 9 && tries++ < 200) {
        const px = e.ax + e.dirX * s + rx * (half + 16), pz = e.az + e.dirZ * s + rz * (half + 16);
        const zone = zoneOf(px, pz);
        if ((zoneCount.get(zone) || 0) >= (CAP[zone] ?? 60) * 1.5) { s += 12; continue; }
        const q = recipe(zone, rng, px, pz, e);
        const off = half + q.setback + q.d * 0.5;
        const cx = e.ax + e.dirX * (s + q.w * 0.5) + rx * off, cz = e.az + e.dirZ * (s + q.w * 0.5) + rz * off;
        if (s + q.w > e.length - 3 || zoneOf(cx, cz) !== zone) { s += 6; continue; }
        const b = make(cx, cz, q.w, q.d, Math.atan2(-rx, -rz), q.height, q.floors, q.style, q.roof, null);
        if (!free(b, q.clear)) { s += 7; continue; }
        commit(b, q.clear); zoneCount.set(zone, (zoneCount.get(zone) || 0) + 1);
        s += q.w + q.gap + ((stretch.get(zone) || 1) - 1) * (pitch.get(zone) || 0);
        if (rng.chance(YARD_CHANCE[zone] || 0)) s += rng.range(24, 48);       // open yards / gardens between plots
        else if (rng.chance(THIN[zone] || 0)) s += rng.range(14, 30);        // courtyards / small gardens (mobile budget)
      }
    }
  }
  // mobile budget: thin over-full districts at random (never a POI building), keeping the street walls mostly intact
  const byZone = new Map();
  for (const b of buildings) { const z = zoneOf(b.x, b.z); if (!byZone.has(z)) byZone.set(z, []); byZone.get(z).push(b); }
  const drop = new Set();
  for (const [zone, list] of byZone) {
    const cap = CAP[zone] ?? 60, free = list.filter((b) => !b.poi && !b.authored);
    if (list.length <= cap) continue;
    rng.shuffle(free);
    for (let i = 0; i < list.length - cap && i < free.length; i++) drop.add(free[i]);
  }
  const kept = buildings.filter((b) => !drop.has(b));
  // deepen: generic buildings grow backwards (away from their street) into the empty block interiors
  hash.clear(); buildings.length = 0;
  for (const b of kept) commit(b, b.clear);
  for (const b of kept) {
    const max = DEEP[b.style];
    if (b.authored || b.poi || !max || b.d >= max) continue;
    const fx = Math.sin(b.yaw), fz = Math.cos(b.yaw), x0 = b.x, z0 = b.z, d0 = b.d;
    let best = d0;
    for (let d = d0 + 3; d <= max + 0.01; d += 3) {
      b.d = d; b.x = x0 - fx * (d - d0) * 0.5; b.z = z0 - fz * (d - d0) * 0.5;
      if (!free(b, b.clear, false, b)) break;
      best = d;
    }
    b.d = round2(best); b.x = round2(x0 - fx * (best - d0) * 0.5); b.z = round2(z0 - fz * (best - d0) * 0.5);
    if (best > d0) { const r = Math.hypot(b.w, b.d) * 0.5; for (let gz = Math.floor((b.z - r) / CELL); gz <= Math.floor((b.z + r) / CELL); gz++) for (let gx = Math.floor((b.x - r) / CELL); gx <= Math.floor((b.x + r) / CELL); gx++) { const key = gx * 8192 + gz; let l = hash.get(key); if (!l) hash.set(key, (l = [])); if (!l.includes(b)) l.push(b); } }
  }
  kept.forEach((b, i) => { b.id = i; b.district = districtAt(b.x, b.z).id; delete b.clear; delete b.authored; });
  return kept;
}


// ---------------------------------------------------------------------------------------------- POIs

/**
 * Resolves the POI list. Modes: 'kerb' = at the kerb of the nearest road next to the hint, yaw along the traffic on
 * that side · 'lane' = in the carriageway of the named road, yaw along a→b · 'point' = exactly at the hint.
 */
export function resolvePois(ctx) {
  const { edges, buildings, decks, queries, warnings } = ctx;
  const up = PIERS.uskudar, ferry = [up.base[0] + up.n[0] * 150, up.base[1] + up.n[1] * 150];
  const head = decks.find((d) => d.id === 'ferry_head');
  const bld = (name) => buildings.find((b) => b.poi === name) || { x: 0, z: 0 };
  const P = (name) => [bld(name).x, bld(name).z];
  const specs = [
    ['ferry_pier', 'Üsküdar İskelesi', 'start', ferry[0], ferry[1], 'lane', { road: 'İskele Yolu', reverse: true }],
    ['garage', 'Rıza Usta Oto Tamir', 'garage', ...P('garage'), 'kerb', {}],
    ['safehouse', 'Deniz\'in Evi', 'safehouse', 470, -70, 'kerb', { claim: 'apartment' }],
    ['hospital', 'Beşiktaş Devlet Hastanesi', 'hospital', ...P('hospital'), 'kerb', { road: 'Barbaros Bulvarı' }],
    ['hospital_2', 'Kadıköy Devlet Hastanesi', 'hospital', ...P('hospital_2'), 'kerb', {}],
    ['police_station', 'Emniyet Müdürlüğü', 'police', ...P('police_station'), 'kerb', {}],
    ['gun_shop', 'Nişan Av Bayii', 'shop', -330, 10, 'kerb', { claim: 'shop' }],
    ['gun_shop_2', 'Kadıköy Av Bayii', 'shop', 530, 540, 'kerb', { claim: 'shop' }],
    ['burger_shop_1', 'Beşiktaş Burgercisi', 'food', -480, -160, 'kerb', { claim: 'shop' }],
    ['burger_shop_2', 'Kadıköy Burgercisi', 'food', 690, 640, 'kerb', { claim: 'shop' }],
    ['burger_shop_3', 'Levent Burgercisi', 'food', -760, -600, 'kerb', { claim: 'shop' }],
    ['clothing_store_1', 'Galata Butik', 'clothes', -560, -30, 'kerb', { claim: 'shop' }],
    ['clothing_store_2', 'Bağdat Butik', 'clothes', 740, 680, 'kerb', { claim: 'shop' }],
    ['respray', 'Gökkuşağı Oto Boya', 'respray', ...P('respray'), 'kerb', {}],
    ['marina_workshop', 'Selin Tekne Atölyesi', 'workshop', ...P('marina_workshop'), 'kerb', { road: 'Marina Yolu' }],
    ['baron_villa', 'Baron\'un Yalısı', 'villa', ...P('baron_villa'), 'kerb', { road: 'Beylerbeyi Caddesi' }],
    ['port_gate', 'Haydarpaşa Liman Kapısı', 'gate', 600, 304, 'kerb', { road: 'Liman Yolu' }],
    ['warehouse_13', '13 Numaralı Depo', 'warehouse', ...P('warehouse_13'), 'kerb', { road: 'Konteyner Yolu' }],
    ['container_yard', 'Konteyner Sahası', 'yard', 470, 380, 'kerb', { road: 'Konteyner Yolu' }],
    ['lighthouse', 'Kız Kulesi', 'landmark', ISLAND.x + 40, CAUSEWAY_Z + 2, 'kerb', { road: 'Kız Kulesi Yolu' }],
    ['viewpoint_kiz_kulesi', 'Kız Kulesi', 'landmark', ISLAND.x + 4, ISLAND.z - 6, 'point'],      // map badge: the tower's café + top terrace
    ['clock_square', 'Dolmabahçe Meydanı', 'landmark', CLOCK_SQUARE.x + 20, CLOCK_SQUARE.z, 'kerb', { road: 'Dolmabahçe Caddesi' }],
    ['scrapyard', 'Hurdalık', 'yard', 1048, 302, 'kerb', {}],
    ['stadium_or_terminal', 'Kadıköy Stadyumu', 'landmark', 860, 600, 'kerb', {}],
    ['beach_club', 'Moda Plaj Kulübü', 'club', inlandX(628, 92), 628, 'kerb', { claim: 'hotel' }],
    ['viewpoint', 'Boğaz Seyir Terası', 'landmark', 1004, -742, 'kerb', { road: 'Seyir Yolu' }],
    ['hospital_3', 'Sarıyer Devlet Hastanesi', 'hospital', ...P('hospital_3'), 'kerb', { road: 'Büyükdere Caddesi' }],
    ['police_station_2', 'Kandilli Karakolu', 'police', ...P('police_station_2'), 'kerb', { road: 'Çamlıca Caddesi' }],
    ['viewpoint_2', 'Hisar Seyir Terası', 'landmark', euroInlandX(-960, 30), -960, 'kerb', { road: 'Rumeli Hisarı Caddesi' }],
    ['viewpoint_3', 'Fenerbahçe Burnu', 'landmark', 622, 962, 'kerb', { road: 'Fener Yolu' }],
    ['airport_terminal', AIRPORT.name, 'airport', AIRPORT.terminal.x, 160, 'kerb', { road: 'Terminal Caddesi' }],
    ['airport_hangar', 'Hangar 2', 'hangar', AIRPORT.hangars[1].x, AIRPORT.hangars[1].z + AIRPORT.hangars[1].d / 2 + 14, 'point', {}],
    ['airport_runway_start', `${AIRPORT.name} Pisti (09)`, 'runway', AIRPORT.runway.ax + 60, AIRPORT.runway.az, 'point', { yaw: Math.atan2(AIRPORT.runway.bx - AIRPORT.runway.ax, AIRPORT.runway.bz - AIRPORT.runway.az) }],
    ['military_gate', `${MILITARY.name} Kapısı`, 'military', MILITARY.road.x1 - 50, MILITARY.road.z, 'lane', { road: 'Askeri Bölge Yolu' }],
    // the outskirts get their own shops (4th enlargement): `face` claims a low building whose FRONT faces a street with a
    // sidewalk near the hint and puts the kerb POI right in front of its door (activitiesShops finds them by name prefix)
    ['burger_shop_4', 'Kağıthane Burgercisi', 'food', -1835, -760, 'kerb', { claim: 'shop', face: true }],
    ['clothing_store_3', 'Kağıthane Butik', 'clothes', -2050, -615, 'kerb', { claim: 'shop', face: true }],
    ['police_station_3', 'Kağıthane Karakolu', 'police', -1700, -885, 'kerb', { claim: 'civic', face: true }],
    ['gun_shop_3', 'Eyüp Av Bayii', 'shop', -1950, -195, 'kerb', { claim: 'shop', face: true }],
    ['clothing_store_4', 'Zeytinburnu Tekstil', 'clothes', -1835, 250, 'kerb', { claim: 'shop', face: true }],
    ['burger_shop_5', 'Bakırköy Burgercisi', 'food', -1780, 410, 'kerb', { claim: 'shop', face: true }],
    ['hospital_4', 'Bakırköy Devlet Hastanesi', 'hospital', -1835, 560, 'kerb', { claim: 'civic', face: true, big: true }],
    ['gun_shop_4', 'Ümraniye Av Bayii', 'shop', 2100, -175, 'kerb', { claim: 'shop', face: true }],
    ['hospital_5', 'Ümraniye Devlet Hastanesi', 'hospital', 1865, 100, 'kerb', { claim: 'civic', face: true, big: true }],
    ['burger_shop_6', 'Ataşehir Burgercisi', 'food', 1865, 420, 'kerb', { claim: 'shop', face: true }],
    ['police_station_4', 'Ataşehir Karakolu', 'police', 2050, 545, 'kerb', { claim: 'civic', face: true }],
    ['clothing_store_5', 'Maltepe Butik', 'clothes', 1865, 800, 'kerb', { claim: 'shop', face: true }],
    ['burger_shop_7', 'Kartal Burgercisi', 'food', 2915, 700, 'kerb', { claim: 'shop', face: true }],
    ['gun_shop_5', 'Kartal Av Bayii', 'shop', 2600, 455, 'kerb', { claim: 'shop', face: true }],
    ['burger_shop_8', 'Pendik Burgercisi', 'food', 3165, 1500, 'kerb', { claim: 'shop', face: true }],
    ['clothing_store_6', 'Büyükdere Butik', 'clothes', -865, -2550, 'kerb', { claim: 'shop', face: true }],
    ['expressway_start', 'Çevre Yolu Anadolu Girişi', 'road', 1000, BRIDGE.z, 'lane', { road: 'Çevre Yolu', reverse: true }],
    ['expressway_end', 'Çevre Yolu Avrupa Çıkışı', 'road', -1030, BRIDGE.z, 'lane', { road: 'Çevre Yolu', reverse: true }],
    // hidden packages
    ['package_1', 'Gizli Paket', 'package', ISLAND.x - 9, ISLAND.z + 10, 'point'],          // inside the islet parapet
    ['package_2', 'Gizli Paket', 'package', head.x + Math.cos(head.yaw) * 16, head.z - Math.sin(head.yaw) * 16, 'point'],
    ['package_3', 'Gizli Paket', 'package', RUMELI_HISARI.x - 6, RUMELI_HISARI.z + RUMELI_HISARI.d / 2 + 14, 'point'],
    ['package_4', 'Gizli Paket', 'package', ANADOLU_HISARI.x, ANADOLU_HISARI.z - ANADOLU_HISARI.d / 2 - 8, 'point'],
    ['package_5', 'Gizli Paket', 'package', 330, 436, 'point'],
    ['package_6', 'Gizli Paket', 'package', -404, 546, 'point'],
    ['package_7', 'Gizli Paket', 'package', -262, -372, 'point'],
    ['package_8', 'Gizli Paket', 'package', inlandX(650, 12), 650, 'point'],
    ['package_9', 'Gizli Paket', 'package', -248, 410, 'point'],
    ['package_10', 'Gizli Paket', 'package', FENER_SITE.x + 14, FENER_SITE.z - 14, 'point'],
    ['package_11', 'Gizli Paket', 'package', euroInlandX(-700, 8), -700, 'point'],
    ['package_12', 'Gizli Paket', 'package', -720, 40, 'point'],
    // street-race start grids
    ['race_1', 'Yarış: Köprü Koşusu', 'race', -1000, BRIDGE.z, 'lane', { road: 'Çevre Yolu' }],
    ['race_2', 'Yarış: Sahil Turu', 'race', euroRoadX(-280), -280, 'lane', { road: 'Çırağan Caddesi' }],
    ['race_3', 'Yarış: Büyükdere Düzlüğü', 'race', -880, -700, 'lane', { road: 'Büyükdere Caddesi' }],
    ['race_4', 'Yarış: Bağdat Caddesi', 'race', 900, 724, 'lane', { road: 'Bağdat Caddesi' }],
    ['race_5', 'Yarış: Üsküdar Sahili', 'race', kordonX(-300), -300, 'lane', { road: 'Üsküdar Sahil Yolu' }],
    ['race_6', 'Yarış: Kennedy Caddesi', 'race', -760, marmaraZ(-760) - 34, 'lane', { road: 'Kennedy Caddesi', reverse: true }],
  ];
  const pois = [];
  for (const spec of specs) {
    const [name, label, type, , , mode, opt = {}] = spec;
    let [, , , hx, hz] = spec;
    const poi = { name, label, type, x: hx, z: hz, yaw: 0, district: '', edge: -1, building: -1 };
    let faced = null;
    if (opt.face) {
      faced = facingSite(hx, hz, opt, edges, buildings, queries);
      if (faced) { hx = faced.x; hz = faced.z; }
    }
    if (mode !== 'point') {
      let best = null, bd = Infinity, bt = 0;
      for (const e of edges) {
        if (faced ? e !== faced.edge : opt.road ? e.name !== opt.road : (e.kind === 'expressway' || e.ring)) continue;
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
    if (!owner && faced) { owner = faced.building; owner.poi = name; owner.style = opt.claim; }
    if (!owner && opt.claim) {                                                 // a free building whose front door faces the kerb POI
      owner = frontOwner(poi, buildings, queries);
      if (owner) { owner.poi = name; owner.style = opt.claim; }
    }
    if (!owner && opt.claim) {
      let bd = 90;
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
      if (opt.yaw !== undefined) poi.yaw = opt.yaw;
    }
    poi.x = round2(poi.x); poi.z = round2(poi.z); poi.yaw = Math.round(poi.yaw * 10000) / 10000;
    poi.district = districtAt(poi.x, poi.z).id;
    pois.push(poi);
  }
  return pois;
}

/**
 * A shop site for a `face` claim: the free building (no POI, not a tower; ≤ 14 floors, or a big one with opt.big) within
 * 110 m of the hint whose FRONT faces a two-sided street (sidewalk, not an expressway / bridge / the ring) across a clear
 * sidewalk: the front facade parallel to the street, 0.5 … 14 m behind the sidewalk, the stretch in front away from the
 * junction boxes, nothing built and no water between the door and the kerb. Returns { building, edge, x, z (front
 * centre = the kerb hint) } or null.
 */
function facingSite(hx, hz, opt, edges, buildings, queries) {
  let best = null, bs = Infinity;
  for (const b of buildings) {
    if (b.poi || b.style === 'tower' || Math.abs(b.x - hx) > 110 || Math.abs(b.z - hz) > 110) continue;
    if (opt.big ? b.w < 22 || b.floors < 3 : b.w < 12 || b.floors > 14) continue;     // (a shop takes the ground floor)
    const fx = Math.sin(b.yaw), fz = Math.cos(b.yaw), Fx = b.x + fx * b.d * 0.5, Fz = b.z + fz * b.d * 0.5;
    for (const e of edges) {
      if ((e.ax < Fx - 45 && e.bx < Fx - 45) || (e.ax > Fx + 45 && e.bx > Fx + 45) || (e.az < Fz - 45 && e.bz < Fz - 45) || (e.az > Fz + 45 && e.bz > Fz + 45)) continue;
      if (e.kind === 'expressway' || e.kind === 'bridge' || e.ring || e.oneWay || !(e.sidewalk > 0)) continue;
      if (Math.abs(e.dirX * fx + e.dirZ * fz) > 0.12) continue;                         // facade parallel to the street
      const t = segParam(Fx, Fz, e.ax, e.az, e.bx, e.bz), s = t * e.length;
      if (s < 16 || s > e.length - 16) continue;                                      // not in a junction box
      const px = e.ax + (e.bx - e.ax) * t, pz = e.az + (e.bz - e.az) * t, vx = px - Fx, vz = pz - Fz;
      const along = vx * fx + vz * fz, gap = along - e.width * 0.5 - e.sidewalk;
      if (gap < 0.5 || gap > 14 || Math.abs(vx * fz - vz * fx) > 1) continue;          // the street lies straight ahead
      let clear = true;
      for (let k = 1; k <= 6 && clear; k++) {
        const x = Fx + fx * along * k / 7, z = Fz + fz * along * k / 7;
        if (queries.isWater(x, z)) clear = false;
        for (const o of buildings) if (o !== b && Math.abs(o.x - x) < 40 && Math.abs(o.z - z) < 40 && pointInRect(x, z, o, 0.4)) { clear = false; break; }
      }
      if (!clear) continue;
      const score = Math.hypot(Fx - hx, Fz - hz) + gap * 2 + (opt.big ? 0 : Math.max(0, b.floors - 4) * 5);
      if (score < bs) { bs = score; best = { building: b, edge: e, x: Fx, z: Fz }; }
    }
  }
  return best;
}

/** Nearest free building (not a tower) within 60 m whose FRONT faces the kerb POI `p` (the POI straight ahead of the
 *  front facade, 2 … 25 m out, nothing built and no water in between), or null. */
function frontOwner(p, buildings, queries) {
  let best = null, bd = Infinity;
  for (const b of buildings) {
    if (b.poi || b.style === 'tower' || Math.abs(b.x - p.x) > 60 || Math.abs(b.z - p.z) > 60) continue;
    const fx = Math.sin(b.yaw), fz = Math.cos(b.yaw), Fx = b.x + fx * b.d * 0.5, Fz = b.z + fz * b.d * 0.5, vx = p.x - Fx, vz = p.z - Fz;
    const along = vx * fx + vz * fz, lat = Math.abs(vx * fz - vz * fx);
    if (along < 2 || along > 25 || lat > b.w * 0.5 - 2) continue;
    const d = Math.hypot(b.x - p.x, b.z - p.z);
    if (d >= bd) continue;
    let clear = true;
    for (let k = 1; k <= 6 && clear; k++) {
      const x = p.x - fx * along * k / 7, z = p.z - fz * along * k / 7;
      if (queries.isWater(x, z)) clear = false;
      for (const o of buildings) if (o !== b && Math.abs(o.x - x) < 40 && Math.abs(o.z - z) < 40 && pointInRect(x, z, o, 0.4)) { clear = false; break; }
    }
    if (clear) { bd = d; best = b; }
  }
  return best;
}

/** Surface of a rect / circle area covering the point, or null (the shore strip and the island are analytic, see layout.js). */
export function areaSurfaceAt(areas, x, z) {
  for (let i = 0; i < areas.length; i++) {
    const a = areas[i];
    if (a.shape === 'rect') { if (pointInRect(x, z, a)) return a.surface; }
    else if (a.shape === 'circle') { const dx = x - a.x, dz = z - a.z; if (dx * dx + dz * dz <= a.radius * a.radius) return a.surface; }
    else if (a.type === 'military' && pointInPoly(x, z, a.points)) return a.surface;
  }
  return null;
}
