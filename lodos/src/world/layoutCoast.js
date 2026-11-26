// Coast, sea bed, islet and bridge-deck model of the Istanbul map ("Boğaz"). Pure analytic functions (no tables),
// shared by the layout generator and — through layout.heightAt / isWater / waterDepthAt — by every other system.
//
// GEOGRAPHY (North = −Z, East = +X)
//   A strait (Boğaz) runs north → south through the middle of the map. The European bank x = euroX(z) has the land
//   WEST of it ("Avrupa Yakası"); the Anatolian bank x = coastX(z) has the land EAST of it ("Anadolu Yakası"). In the
//   south the strait opens into the Marmara sea: the European land ends at z = marmaraZ(x), the Anatolian land east of
//   the Fenerbahçe point at z = anMarmaraZ(x). An inlet (Haliç) cuts into the European side from the strait. Kız
//   Kulesi stands on a small islet (ISLAND) off the Anatolian shore; three Adalar islands (ADALAR, convex polygons,
//   quay-walled) lie in the Marmara. The strait narrows to ≈ 340 m at Rumeli Hisarı (z ≈ −1100).
//   Square map (4th enlargement): north of the old map the strait banks run on to the Black Sea, whose coast z = blackZ(x)
//   has the land SOUTH of it (CAPES.euro / CAPES.anat = Rumeli / Anadolu Feneri); at Kartal (CAPES.pendik) the Anatolian
//   Marmara coast turns south: x = pendX(z) with the land EAST of it (Pendik / Tuzla); BUYUKADA is a big convex island
//   off Maltepe (buyukadaSdf). The spline bank points north of z = −1460 keep the old tangents, so every value of the
//   old map (z ≥ −1460) is unchanged. Splines are evaluated by binary search; f.slope(t) = the ±1 m central difference.
//   `offshore(x, z)` is an approximate signed distance to the nearest waterline (+ = out at sea, − = inland),
//   built as a CSG of the single curves (exact away from corners); adalarSdf(x, z) is the islands' part.
//   Shore profiles by offshore distance u:
//     quay (rıhtım, almost everywhere)  0 on land, vertical stone wall, −4 at its foot
//     open water                        deepens from −4 (50 m offshore) to −10 (130 m offshore) in the strait
//     beach (Moda, Anatolian south)     u ≤ −14 → 0 · smooth slope through −0.5 at u = 0 to −3 at u = 45 · −4 from u = 80
//     islet                             short rocky slope
//   Decks (piers, the low Galata bridge, the Kız Kulesi causeway) are flat at y = 0 over the water.
//   Spans (the elevated Boğaz Köprüsü + its ramps) are corridors whose height follows a piecewise-linear profile.
//
// LEGACY EXPORTS (kept for consumers): coastX / inlandX / offshore-style helpers describe the ANATOLIAN bank (sea to
// the west of coastX(z), exactly like the old bay coast); ISLAND = the Kız Kulesi islet; BEACH_WIDTH / KORDON_OFFSET
// describe the Anatolian seaside promenade strip (waterline → 45.4 m inland is promenade, boulevard centre at 58 m).
import { pointInRect } from './layoutGeom.js';

export const SEA_LEVEL = -0.5;
export const SEA_BED = -4;           // at the foot of the quay walls / the physics floor
export const DEEP = 6;               // extra depth in the middle of the strait (visual: groundAt / waterDepthAt only)
export const BEACH_TOP = 14;        // m inland of the waterline where the sand starts to fall
export const BEACH_WIDTH = 30;      // m of sand inland of the waterline (Moda beach) / promenade lawn elsewhere
export const KORDON_OFFSET = 58;    // Anatolian shore boulevard centre line, m inland of the waterline
export const EURO_OFFSET = 34;      // European shore road centre line, m inland of the waterline
export const PALM_OFFSET = 163;     // legacy
export const ISLAND = Object.freeze({ x: 112, z: 40, rx: 20, rz: 20 });
export const BEACH_Z0 = 585, BEACH_Z1 = 700;       // Moda beach (Anatolian shore), fully formed between these
export const PORT_Z0 = 190, PORT_Z1 = 440;         // Haydarpaşa container quay (straight, x = PORT_X)
export const PORT_X = 318;

const sstep = (a, b, v) => { let t = (v - a) / (b - a); t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); };

/** Catmull-Rom (Hermite) interpolation through [[t, v]] sorted by t; linear beyond the ends. Allocation-free. */
function spline(pts) {
  const n = pts.length, T = pts.map((p) => p[0]), V = pts.map((p) => p[1]);
  const M = V.map((v, i) => (i === 0 ? (V[1] - V[0]) / (T[1] - T[0]) : i === n - 1 ? (V[n - 1] - V[n - 2]) / (T[n - 1] - T[n - 2]) : (V[i + 1] - V[i - 1]) / (T[i + 1] - T[i - 1])));
  const seg = (t) => {                            // binary search: T[lo] < t <= T[hi]
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (t > T[m]) lo = m; else hi = m; }
    return lo;
  };
  const f = (t) => {
    if (!(t > T[0])) return V[0] + M[0] * ((t === t ? t : T[0]) - T[0]);
    if (t >= T[n - 1]) return V[n - 1] + M[n - 1] * (t - T[n - 1]);
    const i = seg(t);
    const h = T[i + 1] - T[i], s = (t - T[i]) / h, s2 = s * s, s3 = s2 * s;
    return (2 * s3 - 3 * s2 + 1) * V[i] + (s3 - 2 * s2 + s) * h * M[i] + (-2 * s3 + 3 * s2) * V[i + 1] + (s3 - s2) * h * M[i + 1];
  };
  /** Central difference (f(t + 1) − f(t − 1)) / 2 in closed form (one segment lookup instead of two evaluations). */
  f.slope = (t) => {
    if (!(t === t)) return M[0];
    if (t - 1 < T[0] || t + 1 > T[n - 1]) return (f(t + 1) - f(t - 1)) * 0.5;
    const i = seg(t - 1);
    if (t + 1 > T[i + 1]) return (f(t + 1) - f(t - 1)) * 0.5;       // the ±1 window straddles a knot
    const h = T[i + 1] - T[i], a = (2 * V[i] - 2 * V[i + 1] + h * M[i] + h * M[i + 1]) / (h * h * h), b = (-3 * V[i] + 3 * V[i + 1] - 2 * h * M[i] - h * M[i + 1]) / (h * h);
    const u = t - T[i];                            // f = a u³ + b u² + M u + V  →  (f(u+1) − f(u−1)) / 2 = a (3u² + 1) + 2 b u + M
    return a * (3 * u * u + 1) + 2 * b * u + M[i];
  };
  return f;
}

/** European waterline (land WEST of it), z → x. North of Bebek the strait narrows at Rumeli Hisarı (z ≈ −1100). */
export const euroX = spline([[-3700, -1500], [-3450, -1000], [-3250, -700], [-3050, -500], [-2850, -420], [-2650, -560], [-2400, -640], [-2150, -520],
  [-1950, -560], [-1750, -420], [-1560, -362], [-1460, -330], [-1360, -298], [-1260, -238], [-1180, -194], [-1100, -164], [-1020, -178], [-930, -212], [-820, -228], [-640, -246], [-440, -262], [-300, -238], [-160, -214], [0, -192], [120, -178], [250, -150], [380, -136], [470, -150], [560, -200]]);
/** European Marmara coast (land NORTH of it), x → z. */
export const marmaraZ = spline([[-3900, 716], [-3400, 708], [-2900, 700], [-2400, 696], [-1800, 686], [-1500, 668], [-1200, 650], [-950, 636], [-700, 618], [-480, 604], [-330, 586], [-220, 556], [-150, 512], [-100, 470]]);
const anatolX = spline([[-3700, 1500], [-3450, 900], [-3250, 560], [-3050, 330], [-2850, 250], [-2650, 340], [-2400, 420], [-2150, 470], [-1950, 430],
  [-1750, 400], [-1560, 352], [-1460, 318], [-1360, 284], [-1260, 232], [-1180, 198], [-1100, 186], [-1010, 202], [-920, 214], [-820, 206], [-640, 194], [-440, 182], [-300, 204], [-150, 232], [0, 250], [120, 266], [160, 292], [PORT_Z0, PORT_X], [PORT_Z1, PORT_X],
  [480, 352], [530, 396], [580, 380], [640, 334], [700, 360], [760, 430], [830, 520], [900, 540], [970, 528], [1040, 520]]);
/** Anatolian Marmara coast (land NORTH of it) east of the Fenerbahçe point, x → z (Caddebostan / Bostancı). */
export const anMarmaraZ = spline([[420, 1075], [520, 1062], [600, 1030], [680, 985], [780, 958], [920, 962], [1080, 975], [1240, 968], [1420, 960], [1600, 958], [1900, 950], [2300, 936], [2700, 944], [3100, 930], [3500, 934]]);
/** Black Sea (Karadeniz) coast (land SOUTH of it), x → z: Kilyos in the west, the Boğaz mouth between the Rumeli Feneri
 *  and Anadolu Feneri capes, Riva in the east. Only consulted north of z = −2900 (BLACK_Z_GUARD). */
export const blackZ = spline([[-3900, -3380], [-3500, -3420], [-3200, -3470], [-2900, -3440], [-2500, -3380], [-2000, -3360], [-1500, -3330], [-1100, -3300], [-800, -3270],
  [-500, -3240], [0, -3220], [500, -3230], [800, -3260], [1200, -3300], [1700, -3330], [2200, -3360], [2700, -3340], [3100, -3390], [3500, -3400]]);
const BLACK_Z_GUARD = -2900;
/** Pendik / Tuzla coast (land EAST of it), z → x: the Anatolian Marmara coast turns south at Kartal (corner ≈ 2962, 935).
 *  Only consulted for z > 860, x > 2500. */
export const pendX = spline([[860, 2990], [940, 2960], [1100, 2905], [1300, 2870], [1500, 2860], [1700, 2800], [1900, 2740], [2100, 2770], [2300, 2830], [2500, 2790],
  [2700, 2720], [2900, 2700], [3100, 2740], [3300, 2760]]);
/** Capes (exact corners of the waterlines): Rumeli Feneri (European bank × Black Sea coast), Anadolu Feneri (Anatolian
 *  bank × Black Sea coast) and the Kartal corner where the Marmara coast turns south to Pendik. [x, z] each. */
export const CAPES = (() => {
  let ze = -3700; while (ze < BLACK_Z_GUARD && ze < blackZ(euroX(ze))) ze += 0.25;
  let za = -3700; while (za < BLACK_Z_GUARD && za < blackZ(anatolX(za))) za += 0.25;
  let xp = 2500; while (xp < 3400 && xp < pendX(anMarmaraZ(xp))) xp += 0.25;
  const r = (v) => Math.round(v * 100) / 100;
  return Object.freeze({ euro: Object.freeze([r(euroX(ze)), r(ze)]), anat: Object.freeze([r(anatolX(za)), r(za)]), pendik: Object.freeze([r(xp), r(anMarmaraZ(xp))]) });
})();
/**
 * Adalar (Princes' Islands-like) — scenery islands in the Marmara, not reachable by road. Each is a convex polygon
 * `pts` (vertices ≥ 30 m apart, so the terrain's shore slabs follow its edges exactly) around { x, z } with nominal
 * radius r.
 */
const islandPoly = (x, z, r, jit) => {
  const n = Math.max(8, Math.floor((2 * Math.PI * r) / 34)), pts = [];
  for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2, k = r * (1 + jit[i % jit.length]); pts.push(Object.freeze([Math.round((x + Math.cos(a) * k) * 100) / 100, Math.round((z + Math.sin(a) * k) * 100) / 100])); }
  return Object.freeze(pts);
};
export const ADALAR = Object.freeze([
  Object.freeze({ id: 'kinali', name: 'Kınalıada', x: -1130, z: 930, r: 62, pts: islandPoly(-1130, 930, 62, [0.04, -0.03, 0.06, 0, -0.05, 0.03, 0.05, -0.02, 0.01, -0.04, 0.02]) }),
  Object.freeze({ id: 'burgaz', name: 'Burgazada', x: -780, z: 955, r: 84, pts: islandPoly(-780, 955, 84, [0.05, 0, -0.04, 0.06, 0.02, -0.05, 0.03, 0.06, -0.03, 0.01, 0.05, -0.02, 0.04, -0.04, 0.02]) }),
  Object.freeze({ id: 'heybeli', name: 'Heybeliada', x: -380, z: 1000, r: 70, pts: islandPoly(-380, 1000, 70, [-0.03, 0.05, 0.02, -0.04, 0.06, 0, -0.02, 0.04, 0.03, -0.05, 0.05, 0.01]) }),
]);
/**
 * Büyükada — the big island off Maltepe (4th enlargement), reached by the low Büyükada Köprüsü (a deck) from the Maltepe
 * coast. Convex polygon (smooth wobbly ellipse, vertices ≈ 34 m apart) like the Adalar; not part of ADALAR (those stay
 * road-less scenery). buyukadaSdf(x, z) is exact within 120 m of its outline, a lower bound beyond.
 */
export const BUYUKADA = (() => {
  const x = 1900, z = 1500, rx = 330, rz = 250, pts = [];
  const n = Math.round((Math.PI * (rx + rz)) / 34);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, k = 1 + 0.035 * Math.sin(2 * a + 1.1) + 0.025 * Math.sin(3 * a - 0.4);
    pts.push(Object.freeze([Math.round((x + Math.cos(a) * rx * k) * 100) / 100, Math.round((z + Math.sin(a) * rz * k) * 100) / 100]));
  }
  return Object.freeze({ id: 'buyukada', name: 'Büyükada', x, z, rx, rz, r: rx, pts: Object.freeze(pts) });
})();
/** Anatolian waterline x (sea to the WEST of it) for a given z. The port quay is straight between PORT_Z0 and PORT_Z1. */
export function coastX(z) {
  if (z >= PORT_Z0 && z <= PORT_Z1) return PORT_X;
  return anatolX(z);
}
coastX.slope = (z) => ((z + 1 < PORT_Z0 || z - 1 > PORT_Z1) ? anatolX.slope(z) : (z - 1 >= PORT_Z0 && z + 1 <= PORT_Z1) ? 0 : (coastX(z + 1) - coastX(z - 1)) * 0.5);
// Haliç: a curved inlet from the strait into the European side (centre polyline + half width, rounded head)
export const HALIC = Object.freeze({ pts: [[-90, 200], [-300, 186], [-480, 162], [-640, 132], [-736, 118]], hw0: 66, hw1: 42 });
const HL = (() => { let s = 0; const acc = [0]; for (let i = 1; i < HALIC.pts.length; i++) { s += Math.hypot(HALIC.pts[i][0] - HALIC.pts[i - 1][0], HALIC.pts[i][1] - HALIC.pts[i - 1][1]); acc.push(s); } return acc; })();

/** Signed distance to the Haliç channel (− inside the water). */
export function halicSdf(x, z) {
  if (x > -40 || x < -800 || z < 30 || z > 290) return 200;
  const P = HALIC.pts, total = HL[HL.length - 1];
  let best = Infinity, bs = 0;
  for (let i = 0; i < P.length - 1; i++) {
    const ax = P[i][0], az = P[i][1], dx = P[i + 1][0] - ax, dz = P[i + 1][1] - az, l2 = dx * dx + dz * dz;
    let t = ((x - ax) * dx + (z - az) * dz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
    const ex = ax + dx * t - x, ez = az + dz * t - z, d = ex * ex + ez * ez;
    if (d < best) { best = d; bs = HL[i] + t * Math.sqrt(l2); }
  }
  const f = bs / total;
  return Math.sqrt(best) - (HALIC.hw0 + (HALIC.hw1 - HALIC.hw0) * f * f);
}

const slopeN = (f, t) => { const d = f.slope ? f.slope(t) : (f(t + 1) - f(t - 1)) * 0.5; return Math.sqrt(1 + d * d); };
/** Distance to the European bank (+ east of it, i.e. in the strait). */
export const euroOff = (x, z) => (x - euroX(z)) / slopeN(euroX, z);
const marmaraOff = (x, z) => (z - marmaraZ(x)) / slopeN(marmaraZ, x);
/** Distance to the Anatolian bank (+ west of it, i.e. in the strait). */
export const anatolOff = (x, z) => (coastX(z) - x) / slopeN(coastX, z);
const anMarOff = (x, z) => (z - anMarmaraZ(x)) / slopeN(anMarmaraZ, x);
/** Distance to the Black Sea coast (+ north of it, at sea). */
export const blackOff = (x, z) => (blackZ(x) - z) / slopeN(blackZ, x);
/** Distance to the Pendik / Tuzla coast (+ west of it, at sea). */
export const pendOff = (x, z) => (pendX(z) - x) / slopeN(pendX, z);
/** Signed distance to a convex island polygon P (− inside). Allocation-free. */
function polySdf(P, x, z) {
  const n = P.length;
  let d2 = Infinity, inside = true;
  for (let k = 0; k < n; k++) {
    const p = P[k], q = P[(k + 1) % n], ex = q[0] - p[0], ez = q[1] - p[1], px = x - p[0], pz = z - p[1];
    if (ex * pz - ez * px < 0) inside = false;
    let t = (px * ex + pz * ez) / (ex * ex + ez * ez); t = t < 0 ? 0 : t > 1 ? 1 : t;
    const dx = px - ex * t, dz = pz - ez * t, dd = dx * dx + dz * dz; if (dd < d2) d2 = dd;
  }
  return inside ? -Math.sqrt(d2) : Math.sqrt(d2);
}
/** Signed distance to Büyükada (− on the island): exact within 120 m of the shore, a lower bound farther out. */
export function buyukadaSdf(x, z, cut = Infinity) {
  const B = BUYUKADA, dx = (x - B.x) / (B.rx * 1.07), dz = (z - B.z) / (B.rz * 1.07), dc = (Math.sqrt(dx * dx + dz * dz) - 1) * B.rz * 1.07;
  if (dc > 120 || dc > cut) return dc;          // (dc lower-bounds the distance: beyond `cut` the caller's minimum stands)
  return polySdf(B.pts, x, z);
}
/** Signed distance to the nearest Adalar island polygon (− on the island), or 1e9 far from them (min(cut, distance) with
 *  `cut`: islands whose lower bound exceeds it are not evaluated). Allocation-free. */
export function adalarSdf(x, z, cut = 1e9) {
  if (z < 780 || x > 0) return 1e9;
  let best = cut;                                                   // (cut: islands farther than this are skipped)
  for (let i = 0; i < ADALAR.length; i++) {
    const a = ADALAR[i], dc = Math.sqrt((x - a.x) * (x - a.x) + (z - a.z) * (z - a.z)) - a.r * 1.1;
    if (dc > best) continue;                                         // lower bound of this island's distance
    const P = a.pts, n = P.length;
    let d2 = Infinity, inside = true;
    for (let k = 0; k < n; k++) {
      const p = P[k], q = P[(k + 1) % n], ex = q[0] - p[0], ez = q[1] - p[1], px = x - p[0], pz = z - p[1];
      if (ex * pz - ez * px < 0) inside = false;                    // counter-clockwise in (x, z): interior on the left
      let t = (px * ex + pz * ez) / (ex * ex + ez * ez); t = t < 0 ? 0 : t > 1 ? 1 : t;
      const dx = px - ex * t, dz = pz - ez * t, dd = dx * dx + dz * dz; if (dd < d2) d2 = dd;
    }
    const d = inside ? -Math.sqrt(d2) : Math.sqrt(d2);
    if (d < best) best = d;
  }
  return best;
}

// offshore / groundAt are pure: a one-entry memo (exact argument match) serves the repeated queries of one point
// (surfaceY → heightAt + surfaceAt + isRoad → isWater … each ask offshore(x, z) again; ≈ 3× fewer evaluations at boot).
let _ofX = NaN, _ofZ = NaN, _ofV = 0, _gX = NaN, _gZ = NaN, _gV = 0;
/** Signed distance to the nearest waterline (+ at sea, − inland). */
export function offshore(x, z) {
  if (x === _ofX && z === _ofZ) return _ofV;
  const v = offshoreRaw(x, z);
  _ofX = x; _ofZ = z; _ofV = v;
  return v;
}
// the bank curves depend on z only (marmara / black-sea curves on x only): lattice scans keep one row (z) or column (x)
// fixed for many calls, so the curve values + slope norms of the last z / x are reused (same arithmetic → exact).
let _zK = NaN, _euX = 0, _euN = 1, _anX = 0, _anN = 1, _xK = NaN, _maZ = 0, _maN = 1, _amZ = 0, _amN = 1;
function offshoreRaw(x, z) {
  if (z !== _zK) { _euX = euroX(z); _euN = slopeN(euroX, z); _anX = coastX(z); _anN = slopeN(coastX, z); _zK = z; }
  let eu = (x - _euX) / _euN;
  const mz = z > 380, am = (z > 760 && x > 300) || z > 1100;
  if ((mz || am) && x !== _xK) { _maZ = marmaraZ(x); _maN = slopeN(marmaraZ, x); _amZ = anMarmaraZ(x); _amN = slopeN(anMarmaraZ, x); _xK = x; }
  if (mz) { const m = (z - _maZ) / _maN; if (m > eu) eu = m; }
  if (eu < 300) { const h = -halicSdf(x, z); if (h > eu) eu = h; }
  let an = (_anX - x) / _anN;
  if (am) { const m = (z - _amZ) / _amN; if (m > an) an = m; }    // (z > 1100: the strait bank's
  // extrapolation south of the Fenerbahçe point must not leave a strip of land in the open Marmara of the square map)
  if (z < BLACK_Z_GUARD) { const k = blackOff(x, z); if (k > eu) eu = k; if (k > an) an = k; }
  if (z > 860 && x > 2500) { const p = pendOff(x, z); if (p < an) an = p; }
  const dx = x - ISLAND.x, dz = z - ISLAND.z;
  let isl = Math.sqrt(dx * dx + dz * dz) - ISLAND.rx;
  // Adalar: islands whose lower bound already exceeds the current minimum cannot change the result (exact)
  if (!(z < 780 || x > 0)) { const cut = eu < an ? (eu < isl ? eu : isl) : (an < isl ? an : isl); const ad = adalarSdf(x, z, cut); if (ad < isl) isl = ad; }
  if (z > 1000 && x > 1300 && x < 2600) { const cut = eu < an ? (eu < isl ? eu : isl) : (an < isl ? an : isl); const bk = buyukadaSdf(x, z, cut); if (bk < isl) isl = bk; }
  return eu < an ? (eu < isl ? eu : isl) : (an < isl ? an : isl);
}

/** Point `dist` metres inland of the ANATOLIAN waterline at z (dist < 0 = out at sea). Returns x. */
export function inlandX(z, dist) {
  return coastX(z) + dist * slopeN(coastX, z);
}
/** Point `dist` metres inland of the Pendik / Tuzla waterline at z. Returns x. */
export function pendInlandX(z, dist) {
  return pendX(z) + dist * slopeN(pendX, z);
}
/** Point `dist` metres inland (south) of the Black Sea waterline at x. Returns z. */
export function blackInlandZ(x, dist) {
  return blackZ(x) + dist * slopeN(blackZ, x);
}
/** Point `dist` metres inland of the EUROPEAN waterline at z. Returns x. */
export function euroInlandX(z, dist) {
  return euroX(z) - dist * slopeN(euroX, z);
}

/** 0 = natural beach, 1 = vertical quay wall (sea wall). */
export function quayFactor(z, x = 1) {
  if (x < 0) return 1;
  return 1 - sstep(BEACH_Z0 - 25, BEACH_Z0, z) * (1 - sstep(BEACH_Z1, BEACH_Z1 + 25, z));
}

function beachProfile(u) {
  if (u <= -BEACH_TOP) return 0;
  if (u >= 80) return SEA_BED;
  if (u <= 45) return -3 * Math.pow((u + BEACH_TOP) / (45 + BEACH_TOP), 1.245);
  return -3 - sstep(45, 80, u);
}

function islandHeight(x, z) {
  const u = Math.hypot(x - ISLAND.x, z - ISLAND.z) - ISLAND.rx;
  if (u <= -4) return 0;
  if (u >= 16) return SEA_BED;
  if (u <= 0) return SEA_LEVEL * sstep(-4, 0, u);
  return SEA_LEVEL + (SEA_BED - SEA_LEVEL) * sstep(0, 16, u);
}

/** Ground height ignoring decks and spans. */
export function groundAt(x, z) {
  if (!(x === x) || !(z === z)) return 0;
  if (x === _gX && z === _gZ) return _gV;
  const v = groundRaw(x, z);
  _gX = x; _gZ = z; _gV = v;
  return v;
}
function groundRaw(x, z) {
  const u = offshore(x, z);
  if (u <= -BEACH_TOP) return 0;
  const dx = x - ISLAND.x, dz = z - ISLAND.z;
  if (dx * dx + dz * dz < 60 * 60) return islandHeight(x, z);
  const q = quayFactor(z, x), deep = u > 50 ? DEEP * sstep(50, 130, u) : 0;   // the strait deepens away from the walls
  if (q >= 1) return u < 0 ? 0 : SEA_BED - deep;
  const b = beachProfile(u);
  return b + ((u < 0 ? 0 : SEA_BED) - b) * q - deep;
}

/**
 * Builds the terrain query functions for decks (oriented rects { x, z, w, d, yaw } lying at y = 0) and spans
 * (elevated corridors { ax, az, dirX, dirZ, length, half, profile: [[s, y]] } — y piecewise linear in s).
 * Returned functions are pure and allocation-free.
 */
export function createCoastQueries(decks, spans = []) {
  let deckMinX = Infinity, deckMaxX = -Infinity;
  for (const d of decks) {
    const r = Math.hypot(d.w, d.d) * 0.5;
    deckMinX = Math.min(deckMinX, d.x - r); deckMaxX = Math.max(deckMaxX, d.x + r);
  }
  const SP = spans.map((s) => ({ ax: s.ax, az: s.az, dx: s.dirX, dz: s.dirZ, len: s.length, half: s.half, S: Float64Array.from(s.profile.map((p) => p[0])), Y: Float64Array.from(s.profile.map((p) => p[1])) }));
  const onDeck = (x, z) => {
    if (x < deckMinX || x > deckMaxX) return false;
    for (let i = 0; i < decks.length; i++) if (pointInRect(x, z, decks[i])) return true;
    return false;
  };
  /** Height of the elevated deck at (x, z), or −1e9 when not on a span. */
  const spanAt = (x, z) => {
    for (let i = 0; i < SP.length; i++) {
      const p = SP[i], rx = x - p.ax, rz = z - p.az, s = rx * p.dx + rz * p.dz;
      if (s < 0 || s > p.len) continue;
      const l = -rx * p.dz + rz * p.dx;
      if (l > p.half || l < -p.half) continue;
      const S = p.S, Y = p.Y;
      let lo = 0, hi = S.length - 1;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (S[m] <= s) lo = m; else hi = m; }
      const f = (s - S[lo]) / (S[hi] - S[lo] || 1);
      return Y[lo] + (Y[hi] - Y[lo]) * (f < 0 ? 0 : f > 1 ? 1 : f);
    }
    return -1e9;
  };
  /** Ground / deck height (what a wheel or a foot stands on). */
  const heightAt = (x, z) => {
    const h = groundAt(x, z), sp = SP.length ? spanAt(x, z) : -1e9;
    if (sp > -1e8 && sp >= h - 0.001) return sp;
    return h < 0 && onDeck(x, z) ? 0 : h;
  };
  const covered = (x, z) => onDeck(x, z) || (SP.length > 0 && spanAt(x, z) > -1e8);
  const isWater = (x, z) => groundAt(x, z) < SEA_LEVEL && !covered(x, z);
  const waterDepthAt = (x, z) => {
    const h = groundAt(x, z);
    return h < SEA_LEVEL && !covered(x, z) ? SEA_LEVEL - h : 0;
  };
  /** Sea surface present (ignores decks and spans): for the ocean renderer. */
  const isSea = (x, z) => groundAt(x, z) < SEA_LEVEL;
  return { heightAt, groundAt, isWater, waterDepthAt, onDeck, spanAt, isSea };
}

/** True on the islet (above the waterline). */
export function onIsland(x, z) {
  const dx = x - ISLAND.x, dz = z - ISLAND.z;
  return dx * dx + dz * dz <= ISLAND.rx * ISLAND.rx;
}

/** Mountain backdrop height outside the playable rectangle (0 inside). Used by terrain and the TV-tower landmark. */
export function hillHeight(x, z, B) {
  const dx = Math.max(B.minX - x, x - B.maxX, 0), dz = Math.max(B.minZ - z, z - B.maxZ, 0), d = Math.hypot(dx, dz);
  if (d <= 0 && x > B.minX && x < B.maxX && z > B.minZ && z < B.maxZ) return 0;
  // on the edge itself the backdrop already sinks where the water leaves the map (no lip of ground above the sea)
  const n1 = Math.sin(x * 0.0061 + 1.3) * Math.cos(z * 0.0053 - 0.4) * 0.5 + Math.sin((x + z) * 0.0127) * 0.3 + Math.sin(x * 0.021 - z * 0.017) * 0.2;
  const n2 = Math.sin(x * 0.043 + z * 0.031) * 0.5 + Math.sin(x * 0.071 - z * 0.083 + 2) * 0.3 + Math.sin(x * 0.13 + z * 0.11) * 0.2;
  const sm = (t) => { t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); };
  let h = 7 * sm(d / 16) + (80 + 50 * n1) * Math.pow(sm((d - 6) / 430), 1.15) + 14 * sm(d / 140) * n2;
  // the hills sink into the water where the strait / Marmara leave the map
  const wet = offshore(Math.min(B.maxX, Math.max(B.minX, x)), Math.min(B.maxZ, Math.max(B.minZ, z)));
  h *= 1 - sstep(-60, 40, wet);
  if (wet > 0) h -= sstep(0, 80, wet) * 7;
  return h;
}
