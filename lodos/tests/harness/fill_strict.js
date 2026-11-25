// NODE script: STRICT "perceived emptiness" coverage of the generated map (what a player sees as bare land).
//   node tests/harness/fill_strict.js [--tag now] [--out .harness/fill_strict] [--cell 8] [--near 12] [--top 25]
// Unlike fill_coverage.js (which counts every lawn / lot / yard area and anything within 15 m of a prop as covered), a
// cell here only counts as LIVED-IN when it is a road / sidewalk / building / landmark / deck, or lies within --near m of
// a building or landmark, or holds ≥ 2 meaningful props (trees, benches, stalls, parked cars …; ground decals, glows,
// shrubs and fences do not count). Intentional open land is reported separately and NOT counted as empty: forest
// ('woods'), airport airside, the military zone, the off-road park, beaches, outskirts farmland (tarla / zeytinlik /
// meyve) and the sea. Output: per-district EMPTY % (urban vs outskirts), the biggest empty patches (connected
// components, centre + size), <out>/<tag>.png (1 px per cell: magenta = empty, light = intentional open, dark grey =
// road, purple = building, green = dressed) and <out>/<tag>.json.
import { writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { generateLayout } from '../../src/world/layout.js';
import { createNav } from '../../src/world/nav.js';
import { placeProps } from '../../src/world/propPlace.js';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const tag = opt('tag', 'now'), out = opt('out', '.harness/fill_strict'), cell = parseFloat(opt('cell', '8')), near = parseFloat(opt('near', '12'));
mkdirSync(out, { recursive: true });

const layout = generateLayout();
const props = placeProps({ layout, nav: createNav(layout) }, { density: 1, vegetation: 1 });
const B = layout.bounds, x0 = B.minX, z0 = B.minZ, nx = Math.ceil((B.maxX - x0) / cell), nz = Math.ceil((B.maxZ - z0) / cell), N = nx * nz;
const C = { open: 0, water: 1, road: 2, solid: 3, intent: 4, dressed: 5, near: 6, empty: 7 };
const COL = [[0, 0, 0], [47, 111, 147], [70, 72, 78], [120, 92, 140], [214, 222, 200], [111, 165, 88], [190, 200, 175], [255, 40, 200]];
const cls = new Uint8Array(N);
const cx = (i) => x0 + (i + 0.5) * cell, cz = (j) => z0 + (j + 0.5) * cell;
const span = (a, b, n, o) => [Math.max(0, Math.floor((a - o) / cell)), Math.min(n - 1, Math.floor((b - o) / cell))];
const fillBox = (ax, az, bx, bz, code, test, force) => {
  const [i0, i1] = span(ax, bx, nx, x0), [j0, j1] = span(az, bz, nz, z0);
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const k = j * nx + i; if ((force || !cls[k]) && test(cx(i), cz(j))) cls[k] = code; }
};
const rectTest = (r, g = 0) => { const c = Math.cos(r.yaw || 0), s = Math.sin(r.yaw || 0), hw = r.w / 2 + g, hd = r.d / 2 + g; return (x, z) => { const dx = x - r.x, dz = z - r.z; return Math.abs(dx * c - dz * s) <= hw && Math.abs(dx * s + dz * c) <= hd; }; };
const inPoly = (pts) => (x, z) => { let ins = false; for (let a = 0, b = pts.length - 1; a < pts.length; b = a++) { const [xa, za] = pts[a], [xb, zb] = pts[b]; if ((za > z) !== (zb > z) && x < ((xb - xa) * (z - za)) / (zb - za) + xa) ins = !ins; } return ins; };
const CODE = 10;
// solids: buildings (+2 m), landmarks, decks
for (const b of layout.buildings) { const R = Math.hypot(b.w, b.d) / 2 + 3; fillBox(b.x - R, b.z - R, b.x + R, b.z + R, CODE + C.solid, rectTest(b, cell * 0.5), true); }
for (const l of layout.landmarks) {
  if (l.type === 'tv_tower' || l.type === 'pylon' || l.type === 'billboard') continue;
  const r = Math.max(3, Math.min(l.radius || 4, 70));
  if (l.w) fillBox(l.x - l.w / 2, l.z - l.d / 2, l.x + l.w / 2, l.z + l.d / 2, CODE + C.solid, () => true, true);
  else fillBox(l.x - r, l.z - r, l.x + r, l.z + r, CODE + C.solid, (x, z) => (x - l.x) ** 2 + (z - l.z) ** 2 <= r * r, true);
}
for (let k = 0; k < N; k++) if (cls[k] >= CODE) cls[k] -= CODE;
for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
  const k = j * nx + i; if (cls[k]) continue;
  const x = cx(i), z = cz(j);
  if (layout.isWater(x, z)) cls[k] = C.water;
  else if (layout.isRoad(x, z)) cls[k] = C.road;
}
// intentional open land
const INTENT_T = new Set(['woods', 'runway', 'taxiway', 'apron', 'airfield', 'military', 'firing_range', 'offroad', 'beach', 'motor_pool', 'helipad', 'parade_ground', 'trailhead']);
const FARM_K = new Set(['tarla', 'zeytinlik', 'meyve', 'koru', 'tasocagi']);
for (const a of layout.areas) {
  if (!(INTENT_T.has(a.type) || FARM_K.has(a.kind))) continue;
  if (a.shape === 'rect') { const R = Math.hypot(a.w, a.d) / 2; fillBox(a.x - R, a.z - R, a.x + R, a.z + R, C.intent, rectTest(a)); }
  else if (a.shape === 'circle') fillBox(a.x - a.radius, a.z - a.radius, a.x + a.radius, a.z + a.radius, C.intent, (x, z) => (x - a.x) ** 2 + (z - a.z) ** 2 <= a.radius ** 2);
  else if (a.points) { let ax = 1e9, az = 1e9, bx = -1e9, bz = -1e9; for (const [x, z] of a.points) { ax = Math.min(ax, x); az = Math.min(az, z); bx = Math.max(bx, x); bz = Math.max(bz, z); } fillBox(ax, az, bx, bz, C.intent, inPoly(a.points)); }
}
// pavement next to a road counts as street; the paved district ground of merkez / eski_carsi elsewhere is open land
const EG = 40, egrid = new Map();
for (const e of layout.edges) { const h = e.width / 2 + e.sidewalk + 2; for (let gx = Math.floor((Math.min(e.ax, e.bx) - h) / EG); gx <= Math.floor((Math.max(e.ax, e.bx) + h) / EG); gx++) for (let gz = Math.floor((Math.min(e.az, e.bz) - h) / EG); gz <= Math.floor((Math.max(e.az, e.bz) + h) / EG); gz++) { const q = gx * 65536 + gz; (egrid.get(q) || egrid.set(q, []).get(q)).push(e); } }
const nearStreet = (x, z) => { const l = egrid.get(Math.floor(x / EG) * 65536 + Math.floor(z / EG)); if (l) for (const e of l) { const h = e.width / 2 + e.sidewalk + 2, dx = e.bx - e.ax, dz = e.bz - e.az, L2 = dx * dx + dz * dz || 1; let t = ((x - e.ax) * dx + (z - e.az) * dz) / L2; t = Math.max(0, Math.min(1, t)); const px = e.ax + dx * t - x, pz = e.az + dz * t - z; if (px * px + pz * pz <= h * h) return true; } return false; };
for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
  const k = j * nx + i; if (cls[k]) continue;
  const s = layout.surfaceAt(cx(i), cz(j));
  if (s === 'sand') cls[k] = C.intent; else if (s === 'water') cls[k] = C.water; else if (s === 'sidewalk' && nearStreet(cx(i), cz(j))) cls[k] = C.road;
}
// props: meaningful ones count per cell
const SKIP = new Set(['shadow', 'glow', 'pool', 'shrub', 'fence', 'bag', 'poster', 'sign', 'bollard', 'tlPole', 'hydrant']);
const cnt = new Uint8Array(N);
for (const kind in props.items) { if (SKIP.has(kind)) continue; const w = /pine|oak|plane|olive|beech|cypress|palm/.test(kind) ? 2 : 1; for (const p of props.items[kind]) { const i = Math.floor((p.x - x0) / cell), j = Math.floor((p.z - z0) / cell); if (i >= 0 && j >= 0 && i < nx && j < nz) cnt[j * nx + i] = Math.min(250, cnt[j * nx + i] + w); } }
for (const p of layout.parkingSpots) { const i = Math.floor((p.x - x0) / cell), j = Math.floor((p.z - z0) / cell); if (i >= 0 && j >= 0 && i < nx && j < nz) cnt[j * nx + i] = Math.min(250, cnt[j * nx + i] + 1); }
for (let k = 0; k < N; k++) if (cls[k] === C.open && cnt[k] >= 2) cls[k] = C.dressed;
// distance (chamfer, ×10 per cell) to solid
const D = new Uint16Array(N), INF = 65000;
for (let k = 0; k < N; k++) D[k] = cls[k] === C.solid ? 0 : INF;
for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const k = j * nx + i; let d = D[k]; if (!d) continue; if (i > 0) d = Math.min(d, D[k - 1] + 10); if (j > 0) { d = Math.min(d, D[k - nx] + 10); if (i > 0) d = Math.min(d, D[k - nx - 1] + 14); if (i < nx - 1) d = Math.min(d, D[k - nx + 1] + 14); } D[k] = d; }
for (let j = nz - 1; j >= 0; j--) for (let i = nx - 1; i >= 0; i--) { const k = j * nx + i; let d = D[k]; if (!d) continue; if (i < nx - 1) d = Math.min(d, D[k + 1] + 10); if (j < nz - 1) { d = Math.min(d, D[k + nx] + 10); if (i < nx - 1) d = Math.min(d, D[k + nx + 1] + 14); if (i > 0) d = Math.min(d, D[k + nx - 1] + 14); } D[k] = d; }
const lim = (near / cell) * 10;
for (let k = 0; k < N; k++) if (cls[k] === C.open) cls[k] = D[k] <= lim ? C.near : C.empty;
// stats
const dist = {}; let land = 0, empty = 0, intent = 0;
for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
  const c = cls[j * nx + i]; if (c === C.water) continue;
  const d = layout.districtAt(cx(i), cz(j)); const s = dist[d.key] ||= { type: d.type, side: d.side, land: 0, empty: 0, intent: 0 };
  s.land++; land++; if (c === C.empty) { s.empty++; empty++; } if (c === C.intent) { s.intent++; intent++; }
}
const pct = (a, b) => Math.round((1000 * a) / Math.max(1, b)) / 10;
const urb = { land: 0, empty: 0 }, outk = { land: 0, empty: 0 };
for (const k in dist) { const s = dist[k]; const g = s.type === 'yamaclar' ? outk : urb; g.land += s.land - s.intent; g.empty += s.empty; }
// patches (4-connected components of empty cells)
const seen = new Uint8Array(N), patches = [];
for (let k0 = 0; k0 < N; k0++) {
  if (cls[k0] !== C.empty || seen[k0]) continue;
  const st = [k0]; seen[k0] = 1; let n = 0, sx = 0, sz = 0, ai = 1e9, aj = 1e9, bi = -1, bj = -1;
  while (st.length) { const k = st.pop(), i = k % nx, j = (k / nx) | 0; n++; sx += i; sz += j; ai = Math.min(ai, i); aj = Math.min(aj, j); bi = Math.max(bi, i); bj = Math.max(bj, j);
    for (const q of [i > 0 ? k - 1 : -1, i < nx - 1 ? k + 1 : -1, j > 0 ? k - nx : -1, j < nz - 1 ? k + nx : -1]) if (q >= 0 && !seen[q] && cls[q] === C.empty) { seen[q] = 1; st.push(q); } }
  const x = cx(sx / n), z = cz(sz / n);
  patches.push({ m2: n * cell * cell, x: Math.round(x), z: Math.round(z), w: (bi - ai + 1) * cell, d: (bj - aj + 1) * cell, district: layout.districtAt(x, z).key });
}
patches.sort((a, b) => b.m2 - a.m2);
const top = patches.slice(0, parseInt(opt('top', '25'), 10));
console.log(`STRICT EMPTY (cell ${cell} m, near ${near} m): total ${pct(empty, land - intent)} % of non-intentional land · urban ${pct(urb.empty, urb.land)} % · outskirts ${pct(outk.empty, outk.land)} %  (empty ${(empty * cell * cell / 1e6).toFixed(2)} km², intentional open ${(intent * cell * cell / 1e6).toFixed(2)} km²)`);
console.log(`buildings ${layout.buildings.length} · landmarks ${layout.landmarks.length} · areas ${layout.areas.length} · props ${props.counts.total}`);
for (const [k, s] of Object.entries(dist).sort((a, b) => pct(b[1].empty, b[1].land - b[1].intent) - pct(a[1].empty, a[1].land - a[1].intent))) console.log(`  ${s.type.padEnd(10)} ${k.padEnd(14)} ${s.side || ''}`.padEnd(40) + ` empty ${String(pct(s.empty, s.land - s.intent)).padStart(5)} %  (${(s.empty * cell * cell / 1e4).toFixed(1)} ha)`);
console.log('biggest empty patches:'); for (const p of top) console.log(`  ${String(p.m2).padStart(7)} m²  at (${p.x}, ${p.z})  ${p.w}×${p.d} m  ${p.district}`);
const rgb = Buffer.alloc(N * 3); for (let k = 0; k < N; k++) { const c = COL[cls[k]]; rgb[k * 3] = c[0]; rgb[k * 3 + 1] = c[1]; rgb[k * 3 + 2] = c[2]; }
function png(w, h, data) {
  const T = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let q = 0; q < 8; q++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; T[n] = c; }
  const crc = (b) => { let c = -1; for (const x of b) c = T[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const raw = Buffer.alloc((w * 3 + 1) * h); for (let y = 0; y < h; y++) data.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3);
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
writeFileSync(`${out}/${tag}.png`, png(nx, nz, rgb));
writeFileSync(`${out}/${tag}.json`, JSON.stringify({ cell, near, total: pct(empty, land - intent), urban: pct(urb.empty, urb.land), outskirts: pct(outk.empty, outk.land), emptyKm2: empty * cell * cell / 1e6, districts: dist, patches: patches.slice(0, 400) }, null, 1));
