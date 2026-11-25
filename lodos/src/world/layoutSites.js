// Authored sites of the Istanbul map shared by the road plan (layoutRoads.js), the city content (layoutCity.js),
// the walk graph (layoutWalk.js), terrain and landmarks: the Boğaz Köprüsü (axis, deck profile, towers), piers,
// mosque / tower / square sites and the roundabout. Pure data + tiny helpers; no three.js.
import { euroX, coastX, euroInlandX, inlandX, marmaraZ } from './layoutCoast.js';

const r2 = (v) => Math.round(v * 100) / 100;

// ------------------------------------------------------------------------------------------- the two Boğaz bridges
// Each has a straight east–west axis z = bridge.z. Main span between the towers (parabolic crown), then ramps with a smooth
// vertical curve, a constant ≤ 5.6 % grade and a second vertical curve down to the at-grade expressway.
function makeBridge(id, name, z) {
  const tw = euroX(z) - 18, te = coastX(z) + 18, xm = (tw + te) * 0.5, Dm = (te - tw) * 0.5;
  const ytop = 27, ytow = 24.5, g0 = 2 * (ytop - ytow) / Dm, gmax = 0.056, L1 = 70, L2 = 90;
  const Lc = (ytow - L1 * (g0 + gmax) * 0.5 - L2 * gmax * 0.5) / gmax, ramp = L1 + Lc + L2;
  /** Deck height at a horizontal distance d from mid-span. */
  const Y = (d) => {
    d = Math.abs(d);
    if (d <= Dm) return ytop - (ytop - ytow) * (d / Dm) * (d / Dm);
    let r = d - Dm;
    if (r >= ramp) return 0;
    let y = ytow;
    const t1 = Math.min(r, L1); y -= g0 * t1 + (gmax - g0) * t1 * t1 / (2 * L1); r -= t1; if (r <= 0) return y;
    const t2 = Math.min(r, Lc); y -= gmax * t2; r -= t2; if (r <= 0) return y;
    return Math.max(0, y - (gmax * r - gmax * r * r / (2 * L2)));
  };
  // stations (distance from mid-span, ≥ 0): fine on the curves, sparse on the constant grade
  const ds = [];
  for (let d = 0; d < Dm - 1; d += Dm / 8) ds.push(d);
  for (let r = 0; r < L1; r += 10) ds.push(Dm + r);
  const n = Math.max(1, Math.round(Lc / 100));
  for (let i = 0; i < n; i++) ds.push(Dm + L1 + (Lc * i) / n);
  for (let r = 0; r <= L2 + 1e-6; r += 10) ds.push(Dm + L1 + Lc + r);
  const stations = [...ds.slice(1).reverse().map((d) => -d), ...ds];          // signed, west → east
  return Object.freeze({
    id, name, z, xm, Dm, towerW: tw, towerE: te, ytop, ytow, gmax, ramp, footW: xm - Dm - ramp, footE: xm + Dm + ramp, Y,
    stations: stations.map((d) => [r2(xm + d), r2(Y(d))]),
    towerHeight: 78,                         // tower top above the ground
    legOffset: 17.5,                         // tower legs: ± this from the axis
    anchorW: xm - Dm - 125, anchorE: xm + Dm + 125,
  });
}
/** Both suspension bridges, south → north: the Boğaz Köprüsü (Çevre Yolu) and the Fatih Sultan Mehmet Köprüsü (Kuzey Otoyolu). */
export const BRIDGES = Object.freeze([makeBridge('bogaz', 'Boğaz Köprüsü', -440), makeBridge('fsm', 'Fatih Sultan Mehmet Köprüsü', -1180)]);
/** Legacy: the (southern) Boğaz Köprüsü. */
export const BRIDGE = BRIDGES[0];
/** True when (x, z) lies within `pad` metres of an elevated bridge corridor (deck + ramps). */
export function nearBridge(x, z, pad) {
  for (const b of BRIDGES) if (Math.abs(z - b.z) < pad && x > b.footW - 30 && x < b.footE + 30) return true;
  return false;
}

// ------------------------------------------------------------------------------------------- piers
/** Pier axis: base point on the shore road side + unit vector out to sea. */
const anPier = (z) => { const m = (coastX(z + 1) - coastX(z - 1)) * 0.5, l = Math.hypot(1, m); return { base: [inlandX(z, 58), z], n: [-1 / l, m / l] }; };
const euPier = (z) => { const m = (euroX(z + 1) - euroX(z - 1)) * 0.5, l = Math.hypot(1, m); return { base: [euroInlandX(z, 34), z], n: [1 / l, -m / l] }; };
export const PIERS = Object.freeze({
  uskudar: { ...anPier(-205), name: 'Üsküdar İskelesi', inland: 58 },
  kadikoy: { ...anPier(520), name: 'Kadıköy İskelesi', inland: 58 },
  besiktas: { ...euPier(-215), name: 'Beşiktaş İskelesi', inland: 34 },
  eminonu: { ...euPier(345), name: 'Eminönü İskelesi', inland: 34 },
});

// ------------------------------------------------------------------------------------------- sites
export const ROUNDABOUT = Object.freeze({ x: 640, z: 560, radius: 24, name: 'Altıyol Meydanı' });
export const KIZ_KULESI = Object.freeze({ x: 112, z: 40 });
export const CAUSEWAY_Z = 40;
/** Mosques: x, z, dome radius (m), minarets, name, court (courtyard w × d), yaw. */
export const MOSQUES = Object.freeze([
  { id: 'sultanahmet', name: 'Sultanahmet Camii', x: -360, z: 488, dome: 17, minarets: 6, court: [92, 112], yaw: 0 },
  { id: 'suleymaniye', name: 'Süleymaniye Camii', x: -540, z: 318, dome: 16, minarets: 4, court: [84, 104], yaw: 0 },
  { id: 'yenicami', name: 'Yeni Cami', x: -335, z: 322, dome: 11, minarets: 2, court: [54, 62], yaw: Math.PI / 2 },
  { id: 'fatih', name: 'Fatih Camii', x: -760, z: 420, dome: 13, minarets: 2, court: [66, 80], yaw: 0 },
  { id: 'ortakoy', name: 'Ortaköy Camii', x: -282, z: -386, dome: 7, minarets: 2, court: [30, 26], yaw: -Math.PI / 2 },
  { id: 'mihrimah', name: 'Mihrimah Sultan Camii', x: 345, z: -150, dome: 10, minarets: 2, court: [50, 56], yaw: -Math.PI / 2 },
  { id: 'eyupsultan', name: 'Eyüp Sultan Camii', x: -1625, z: -105, dome: 12, minarets: 2, court: [64, 76], yaw: 0 },
]);
export const GALATA = Object.freeze({ x: -420, z: 30, name: 'Galata Kulesi' });
export const CLOCK_SQUARE = Object.freeze({ x: -278, z: -112, w: 52, d: 46, name: 'Dolmabahçe Meydanı' });
export const BAZAAR = Object.freeze({ x: -470, z: 440, w: 96, d: 56, name: 'Kapalıçarşı' });
export const LIGHTHOUSE_SITE = Object.freeze({ x: -420, z: r2(marmaraZ(-420) - 9), name: 'Ahırkapı Feneri' });
export const ORTAKOY_PLAZA = Object.freeze({ x: -282, z: -386, w: 64, d: 44, name: 'Ortaköy Meydanı' });

/** Haliç bridge (low, at sea level): x of its axis. */
export const GALATA_BRIDGE_X = -262;

// ------------------------------------------------------------------------------------------- the northern Boğaz + Fenerbahçe
/** Rumeli Hisarı: fortress on the European hillside at the narrows (inland of the shore road). w × d world-aligned. */
export const RUMELI_HISARI = Object.freeze({ x: r2(euroInlandX(-1035, 92)), z: -1035, w: 84, d: 100, radius: 54, name: 'Rumeli Hisarı' });
/** Anadolu Hisarı: the small fortress on the Asian waterfront, between the water and the shore road. */
export const ANADOLU_HISARI = Object.freeze({ x: r2(inlandX(-1000, 38)), z: -1000, w: 40, d: 44, radius: 26, name: 'Anadolu Hisarı' });
/** Fenerbahçe Feneri at the tip of the Fenerbahçe point. */
export const FENER_SITE = Object.freeze({ x: 545, z: 1036, name: 'Fenerbahçe Feneri' });


// ------------------------------------------------------------------------------------------- the 3rd enlargement
/**
 * Lodos Havalimanı (fictional, inspired by the old Yeşilköy airport) in the far west on the Marmara coast. All rects
 * are world-aligned { x, z, w, d }. The runway runs west → east (a → b); threshold numbers: '09' at a, '27' at b.
 * Airside is fenced (fence polygon, closed) with one vehicle gate (Kargo Kapısı) where Kargo Yolu ends.
 */
export const AIRPORT = (() => {
  const rw = { ax: -3600, az: 470, bx: -2350, bz: 470, width: 45 };
  return Object.freeze({
    id: 'lodos', name: 'Lodos Havalimanı',
    runway: Object.freeze(rw),
    taxiway: Object.freeze({ z: 370, x0: -3560, x1: -2390, width: 23, links: Object.freeze([-3560, -2975, -2390]) }),
    apron: Object.freeze({ x: -3047.5, z: 301.5, w: 995, d: 113 }),
    terminal: Object.freeze({ x: -2850, z: 196, w: 220, d: 40, height: 19 }),
    tower: Object.freeze({ x: -2660, z: 198, height: 48, radius: 9 }),
    hangars: Object.freeze([[-3500, 280], [-3420, 280], [-3340, 280]].map(([x, z]) => Object.freeze({ x, z, w: 64, d: 50, height: 17 }))),
    fence: Object.freeze([[-3770, 225], [-2130, 225], [-2130, 640], [-3770, 640]]),
    gate: Object.freeze({ x: -3250, z: 225, name: 'Kargo Kapısı' }),
    carPark: Object.freeze({ x: -2850, z: 119, w: 200, d: 32 }),
    approach: Object.freeze({ west: 150, east: 200, spacing: 30 }),
  });
})();

/**
 * Poyraz Askeri Bölgesi (fictional military zone) on the north-eastern hills of the Anatolian side. polygon = the
 * fence line (closed, counter-clockwise in x/z); the only opening is the guarded gate on the west fence, reached by
 * Askeri Bölge Yolu from the Kuzey Marmara Yolu expressway.
 */
export const MILITARY = Object.freeze({
  id: 'poyraz', name: 'Poyraz Askeri Bölgesi',
  polygon: Object.freeze([[2640, -1135], [2640, -610], [2980, -540], [3310, -600], [3310, -1135]]),
  gate: Object.freeze({ x: 2640, z: -880, yaw: Math.PI / 2 }),     // yaw: heading INTO the base
  road: Object.freeze({ x0: 2450, x1: 2627, z: -880 }),
  helipad: Object.freeze({ x: 3170, z: -790, radius: 15 }),
  motorPool: Object.freeze({ x: 3060, z: -1030, w: 130, d: 96 }),
  range: Object.freeze({ x: 2930, z: -665, w: 320, d: 50 }),
  parade: Object.freeze({ x: 2860, z: -780, w: 90, d: 64 }),
});
