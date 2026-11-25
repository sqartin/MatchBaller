// Land-coverage measurement of a generated layout (pure, no DOM: runs in node and in the browser harness).
//   measureCoverage(layout, props, { cell = 5, near = 15 }) → { nx, nz, cell, x0, z0, cls: Uint8Array, stats }
// Every cell centre of a `cell`-metre grid over the bounds is classified (first match wins):
//   building footprint · water · road (carriageway) · area by type (paved / green / yard / forest / special) ·
//   beach (sand) · sidewalk / promenade · bare ground with a prop or tree in the cell ('dressed') · bare ground within
//   `near` m of any of the above except water ('near') · EMPTY (bare ground, nothing within `near` m).
// stats: { total: { land, empty, pct, byClass }, districts: { key: { name, type, land, empty, pct } } }.
// Used by tests/harness/fill_coverage.js (node: table + PNG map) and fill_map.js (browser).

export const CLS = {
  out: 0, water: 1, building: 2, road: 3, sidewalk: 4, beach: 5, paved: 6, green: 7, yard: 8, forest: 9, special: 10,
  field: 11, landmark: 12, dressed: 13, near: 14, empty: 15,
};
export const CLS_NAMES = Object.keys(CLS);
export const CLS_COLORS = [
  [40, 44, 50], [47, 111, 147], [120, 92, 140], [58, 61, 66], [167, 163, 154], [236, 217, 160], [214, 199, 168], [111, 165, 88],
  [93, 101, 112], [52, 104, 46], [150, 132, 70], [196, 186, 96], [179, 18, 60], [140, 190, 110], [210, 220, 196], [255, 40, 200],
];
const AREA_CLS = {
  plaza: CLS.paved, promenade: CLS.paved, quay: CLS.paved, helipad: CLS.special, parade_ground: CLS.special,
  park: CLS.green, garden: CLS.green, island: CLS.paved, stadium: CLS.paved, beach: CLS.beach,
  parking: CLS.yard, truck_park: CLS.yard, container_yard: CLS.yard, scrapyard: CLS.yard, tank_farm: CLS.yard, motor_pool: CLS.special,
  woods: CLS.forest, offroad: CLS.special, trailhead: CLS.yard,
  runway: CLS.special, taxiway: CLS.special, apron: CLS.special, airfield: CLS.special, firing_range: CLS.special, military: CLS.special,
  field: CLS.field, orchard: CLS.field, farm: CLS.field, greenhouse: CLS.field, quarry: CLS.yard, cemetery: CLS.green,
};
const SKIP_PROPS = new Set(['shadow', 'glow', 'pool']);
// area types whose interior only counts as covered where something stands within `near` m (a bare 100 m lawn is empty)
const HOLLOW = new Set(['park', 'garden', 'plaza', 'parking', 'truck_park', 'container_yard', 'scrapyard', 'cemetery']);

export function measureCoverage(layout, props, opt = {}) {
  const cell = opt.cell || 5, near = opt.near ?? 15;
  const B = layout.bounds, x0 = B.minX, z0 = B.minZ;
  const nx = Math.ceil((B.maxX - x0) / cell), nz = Math.ceil((B.maxZ - z0) / cell);
  const N = nx * nz, cls = new Uint8Array(N);
  const cx = (i) => x0 + (i + 0.5) * cell, cz = (j) => z0 + (j + 0.5) * cell;
  const span = (a, b, n, o) => [Math.max(0, Math.floor((a - o) / cell)), Math.min(n - 1, Math.floor((b - o) / cell))];
  const fillBox = (ax, az, bx, bz, code, test, force) => {
    const [i0, i1] = span(ax, bx, nx, x0), [j0, j1] = span(az, bz, nz, z0);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const k = j * nx + i; if ((force || !cls[k]) && test(cx(i), cz(j))) cls[k] = code; }
  };
  const rectTest = (r) => { const c = Math.cos(r.yaw || 0), s = Math.sin(r.yaw || 0), hw = r.w / 2, hd = r.d / 2; return (x, z) => { const dx = x - r.x, dz = z - r.z; return Math.abs(dx * c - dz * s) <= hw && Math.abs(dx * s + dz * c) <= hd; }; };
  const inPoly = (pts) => (x, z) => { let ins = false; for (let a = 0, b = pts.length - 1; a < pts.length; b = a++) { const [xa, za] = pts[a], [xb, zb] = pts[b]; if ((za > z) !== (zb > z) && x < ((xb - xa) * (z - za)) / (zb - za) + xa) ins = !ins; } return ins; };
  // buildings (always mark at least the centre cell), landmarks
  for (const b of layout.buildings) {
    const R = Math.hypot(b.w, b.d) / 2;
    fillBox(b.x - R, b.z - R, b.x + R, b.z + R, CLS.building, rectTest(b), true);
    const i = Math.floor((b.x - x0) / cell), j = Math.floor((b.z - z0) / cell); if (i >= 0 && j >= 0 && i < nx && j < nz) cls[j * nx + i] = CLS.building;
  }
  for (const l of layout.landmarks) {
    if (l.type === 'tv_tower') continue;
    const r = Math.max(2, Math.min(l.radius || 4, 60));
    if (l.w) fillBox(l.x - l.w / 2, l.z - l.d / 2, l.x + l.w / 2, l.z + l.d / 2, CLS.landmark, () => true);
    else fillBox(l.x - r, l.z - r, l.x + r, l.z + r, CLS.landmark, (x, z) => (x - l.x) ** 2 + (z - l.z) ** 2 <= r * r);
  }
  // water + roads (per cell)
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i; if (cls[k]) continue;
    const x = cx(i), z = cz(j);
    if (layout.isWater(x, z)) cls[k] = CLS.water;
    else if (layout.isRoad(x, z)) cls[k] = CLS.road;
  }
  // areas (layout order = surfaceAt priority)
  const hollow = new Uint8Array(N);
  for (const a of layout.areas) {
    // farm fields and quarries are intentional open land (CLS.field, not hollow); every other kind follows its type
    const fieldKind = a.kind === 'tarla' || a.kind === 'tasocagi';
    const code0 = fieldKind ? CLS.field : AREA_CLS[a.type] || CLS.paved, code = !fieldKind && HOLLOW.has(a.type) ? code0 + 100 : code0;
    if (a.shape === 'rect') { const R = Math.hypot(a.w, a.d) / 2; fillBox(a.x - R, a.z - R, a.x + R, a.z + R, code, rectTest(a)); }
    else if (a.shape === 'circle') fillBox(a.x - a.radius, a.z - a.radius, a.x + a.radius, a.z + a.radius, code, (x, z) => (x - a.x) ** 2 + (z - a.z) ** 2 <= a.radius * a.radius);
    else if (a.points) {
      let ax = Infinity, az = Infinity, bx = -Infinity, bz = -Infinity;
      for (const [x, z] of a.points) { ax = Math.min(ax, x); az = Math.min(az, z); bx = Math.max(bx, x); bz = Math.max(bz, z); }
      fillBox(ax, az, bx, bz, code, inPoly(a.points));
    }
  }
  for (let k = 0; k < N; k++) if (cls[k] >= 100) { cls[k] -= 100; hollow[k] = 1; }
  // remaining cells: sand / sidewalk / bare
  const BARE = 250;
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i; if (cls[k]) continue;
    const s = layout.surfaceAt(cx(i), cz(j));
    cls[k] = s === 'sand' ? CLS.beach : s === 'sidewalk' ? CLS.sidewalk : s === 'water' ? CLS.water : BARE;
  }
  for (let k = 0; k < N; k++) if (cls[k] === BARE) hollow[k] = 1;
  // props / trees / parking bays dress hollow cells
  const dot = (x, z) => {
    const i = Math.floor((x - x0) / cell), j = Math.floor((z - z0) / cell);
    if (i < 0 || j < 0 || i >= nx || j >= nz) return;
    const k = j * nx + i; if (!hollow[k]) return; hollow[k] = 0; if (cls[k] === BARE) cls[k] = CLS.dressed;
  };
  if (props) for (const kind in props.items) { if (!SKIP_PROPS.has(kind)) for (const p of props.items[kind]) dot(p.x, p.z); }
  for (const p of layout.parkingSpots) dot(p.x, p.z);
  // chamfer distance (cells × 10) to the nearest content cell (anything but hollow / water / out)
  const D = new Uint16Array(N), INF = 65000;
  for (let k = 0; k < N; k++) D[k] = hollow[k] || cls[k] === CLS.water ? INF : 0;
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i; let d = D[k]; if (!d) continue;
    if (i > 0) d = Math.min(d, D[k - 1] + 10);
    if (j > 0) { d = Math.min(d, D[k - nx] + 10); if (i > 0) d = Math.min(d, D[k - nx - 1] + 14); if (i < nx - 1) d = Math.min(d, D[k - nx + 1] + 14); }
    D[k] = d;
  }
  for (let j = nz - 1; j >= 0; j--) for (let i = nx - 1; i >= 0; i--) {
    const k = j * nx + i; let d = D[k]; if (!d) continue;
    if (i < nx - 1) d = Math.min(d, D[k + 1] + 10);
    if (j < nz - 1) { d = Math.min(d, D[k + nx] + 10); if (i < nx - 1) d = Math.min(d, D[k + nx + 1] + 14); if (i > 0) d = Math.min(d, D[k + nx - 1] + 14); }
    D[k] = d;
  }
  const lim = (near / cell) * 10;
  for (let k = 0; k < N; k++) {
    if (cls[k] === BARE) cls[k] = D[k] <= lim ? CLS.near : CLS.empty;
    else if (hollow[k] && D[k] > lim) cls[k] = CLS.empty;          // a bare stretch inside a park / lot / plaza
  }
  // stats
  const byClass = new Array(CLS_NAMES.length).fill(0), districts = {};
  let land = 0, empty = 0;
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const c = cls[j * nx + i]; byClass[c]++;
    if (c === CLS.water || c === CLS.out) continue;
    const d = layout.districtAt(cx(i), cz(j)); let s = districts[d.key];
    if (!s) s = districts[d.key] = { name: d.name, type: d.type, land: 0, empty: 0, forest: 0, special: 0, field: 0 };
    s.land++; land++;
    if (c === CLS.empty) { s.empty++; empty++; }
    else if (c === CLS.forest) s.forest++; else if (c === CLS.special) s.special++; else if (c === CLS.field) s.field++;
  }
  const area = cell * cell;
  for (const k in districts) { const s = districts[k]; s.pct = Math.round((1000 * s.empty) / s.land) / 10; s.km2 = Math.round((s.land * area) / 1e4) / 100; }
  return {
    nx, nz, cell, x0, z0, cls,
    stats: { total: { land, empty, pct: Math.round((1000 * empty) / land) / 10, byClass: Object.fromEntries(CLS_NAMES.map((n, i) => [n, Math.round((byClass[i] * area) / 1e4) / 100])) }, districts },
  };
}
