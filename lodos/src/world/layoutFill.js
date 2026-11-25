// "No empty city": an occupancy raster of the generated city (roads + sidewalks, junction discs, the shore strip,
// areas, landmarks, decks, buildings) and a greedy filler that turns every vacant lot left between the buildings
// into a paved / green area that suits its district: parks, plazas (meydan / pazar yeri), car parks, cemeteries
// (mezarlık, cypress gardens), truck parks, container and scrap yards. Used only by world/layout.js.
//
// Filled areas are ordinary layout.areas entries (shape 'rect', reserved: true) with `fill: true` so cheaper
// consumers can treat them lightly (props scatter a sparse set, the walk graph skips them, lots get one bay row).
import { distSqToSeg, pointInPoly, round2 } from './layoutGeom.js';
import { offshore } from './layoutCoast.js';

const CELL = 4;

/** Occupancy raster over the bounds: 1 = taken. */
export function createOccupancy(bounds) {
  const x0 = bounds.minX, z0 = bounds.minZ;
  const nx = Math.ceil((bounds.maxX - x0) / CELL), nz = Math.ceil((bounds.maxZ - z0) / CELL);
  const g = new Uint8Array(nx * nz);
  const cx = (i) => x0 + (i + 0.5) * CELL, cz = (j) => z0 + (j + 0.5) * CELL;
  const span = (a, b, n, o) => [Math.max(0, Math.floor((a - o) / CELL)), Math.min(n - 1, Math.floor((b - o) / CELL))];
  const occ = {
    nx, nz, x0, z0, cell: CELL, g, cx, cz,
    /** Mark every cell whose centre passes test(x, z) inside the box. */
    markBox(ax, az, bx, bz, test) {
      const [i0, i1] = span(ax, bx, nx, x0), [j0, j1] = span(az, bz, nz, z0);
      for (let j = j0; j <= j1; j++) { const z = cz(j); for (let i = i0; i <= i1; i++) { const k = j * nx + i; if (!g[k] && test(cx(i), z)) g[k] = 1; } }
    },
    markSeg(ax, az, bx, bz, half) {
      const h = half + CELL * 0.5, h2 = h * h;
      occ.markBox(Math.min(ax, bx) - h, Math.min(az, bz) - h, Math.max(ax, bx) + h, Math.max(az, bz) + h, (x, z) => distSqToSeg(x, z, ax, az, bx, bz) <= h2);
    },
    markCircle(x, z, r) { const r2 = (r + CELL * 0.5) ** 2; occ.markBox(x - r - CELL, z - r - CELL, x + r + CELL, z + r + CELL, (px, pz) => (px - x) ** 2 + (pz - z) ** 2 <= r2); },
    markRect(rc, grow) {
      const R = Math.hypot(rc.w, rc.d) * 0.5 + grow + CELL, c = Math.cos(rc.yaw || 0), s = Math.sin(rc.yaw || 0);
      const hw = rc.w * 0.5 + grow + CELL * 0.5, hd = rc.d * 0.5 + grow + CELL * 0.5;
      const [i0, i1] = span(rc.x - R, rc.x + R, nx, x0), [j0, j1] = span(rc.z - R, rc.z + R, nz, z0);
      for (let j = j0; j <= j1; j++) {
        const dz = cz(j) - rc.z;
        for (let i = i0; i <= i1; i++) { const dx = cx(i) - rc.x; if (Math.abs(dx * c - dz * s) <= hw && Math.abs(dx * s + dz * c) <= hd) g[j * nx + i] = 1; }
      }
    },
    markPoly(points) {
      let ax = Infinity, az = Infinity, bx = -Infinity, bz = -Infinity;
      for (const [x, z] of points) { ax = Math.min(ax, x); az = Math.min(az, z); bx = Math.max(bx, x); bz = Math.max(bz, z); }
      occ.markBox(ax - CELL, az - CELL, bx + CELL, bz + CELL, (x, z) => pointInPoly(x, z, points));
    },
    markArea(a, grow = 1) {
      if (a.shape === 'rect') occ.markRect(a, grow);
      else if (a.shape === 'circle') occ.markCircle(a.x, a.z, a.radius + grow);
      else if (a.points) occ.markPoly(a.points);
    },
  };
  return occ;
}

/** Marks everything that is not vacant land. shoreClear(x, z) = metres kept free inland of the waterline. */
export function markCity(occ, { edges, nodes, areas, landmarks, decks, buildings, shoreClear, margin = 12 }) {
  const { nx, nz, g, cx, cz } = occ;
  // the shore strip and the sea: coarse 8 × 8 cell blocks, refined near the waterline
  const B = 8, S = B * CELL;
  for (let bj = 0; bj < nz; bj += B) for (let bi = 0; bi < nx; bi += B) {
    const mx = cx(bi) + S * 0.5 - CELL * 0.5, mz = cz(bj) + S * 0.5 - CELL * 0.5, u = offshore(mx, mz);
    if (u < -(60 + S)) continue;
    const all = u > S;
    // band blocks: 4 × 4 cell sub-blocks first (offshore is ~1-Lipschitz; half diagonal 11.3 m, shoreClear 5 … 50 m)
    for (let sj = bj; sj < Math.min(nz, bj + B); sj += 4) for (let si = bi; si < Math.min(nx, bi + B); si += 4) {
      const su = all ? 1e9 : offshore(cx(si) + CELL * 1.5, cz(sj) + CELL * 1.5);
      if (su < -70) continue;
      const full = su > 8;
      for (let j = sj; j < Math.min(nz, sj + 4); j++) for (let i = si; i < Math.min(nx, si + 4); i++) {
        if (full) { g[j * nx + i] = 1; continue; }
        const x = cx(i), z = cz(j);
        if (offshore(x, z) > -shoreClear(x, z) - 2) g[j * nx + i] = 1;
      }
    }
  }
  // map margin
  const mc = Math.ceil(margin / CELL);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) if (i < mc || j < mc || i >= nx - mc || j >= nz - mc) g[j * nx + i] = 1;
  for (const e of edges) occ.markSeg(e.ax, e.az, e.bx, e.bz, e.width * 0.5 + e.sidewalk + (e.kind === 'expressway' ? 6 : 1.5));
  for (const n of nodes) { let r = 0; for (const id of n.edges) r = Math.max(r, edges[id].width * 0.5 + edges[id].sidewalk + 1.5); occ.markCircle(n.x, n.z, r); }
  for (const a of areas) occ.markArea(a, 1);
  for (const l of landmarks) occ.markCircle(l.x, l.z, l.radius + 2);
  for (const d of decks) occ.markRect(d, 2);
  for (const b of buildings) occ.markRect(b, 2.5);
}

/**
 * Greedy vacant-rectangle finder: scans the raster row by row and takes, at the first free cell of every vacant
 * region, the largest axis-aligned rectangle (≥ minSide, ≤ maxSide, aspect ≤ 3) — then marks it and goes on.
 * minSideAt(x, z) → minimum side (m) at that place (or 0 = leave vacant). Returns [{ x, z, w, d }] in metres.
 */
export function findVacant(occ, minSideAt, maxSide = 120) {
  const { nx, nz, g, cx, cz } = occ;
  const maxC = Math.floor(maxSide / CELL);
  const run = new Uint16Array(nx * nz);
  const rowRuns = (j, from, start) => {               // run lengths of row j, recomputed from column `from` leftwards
    let r = from + 1 < nx ? run[j * nx + from + 1] : 0;
    for (let i = from; i >= 0; i--) {
      const k = j * nx + i;
      if (g[k]) { run[k] = 0; r = 0; if (i < start) break; } else { r = Math.min(r + 1, 65535); run[k] = r; }
    }
  };
  for (let j = 0; j < nz; j++) rowRuns(j, nx - 1, 0);
  const out = [];
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      if (g[k]) continue;
      const minS = minSideAt(cx(i), cz(j));
      if (!minS) continue;
      const minC = Math.ceil(minS / CELL);
      if (run[k] < minC) { i += Math.max(0, run[k] - 1); continue; }
      let w = Math.min(run[k], maxC), best = 0, bw = 0, bh = 0;
      for (let h = 1; h <= maxC && j + h - 1 < nz; h++) {
        const r = run[(j + h - 1) * nx + i];
        if (g[(j + h - 1) * nx + i]) break;
        w = Math.min(w, r);
        if (w < minC) break;
        if (h >= minC) {
          const ww = Math.min(w, h * 3), hh = Math.min(h, ww * 3), a = ww * hh;
          if (a > best) { best = a; bw = ww; bh = hh; }
        }
      }
      if (!best) continue;
      for (let jj = j; jj < j + bh; jj++) { for (let ii = i; ii < i + bw; ii++) g[jj * nx + ii] = 1; rowRuns(jj, i + bw - 1, i); }
      out.push({ x: occ.x0 + (i + bw / 2) * CELL, z: occ.z0 + (j + bh / 2) * CELL, w: bw * CELL, d: bh * CELL });
      i += bw - 1;
    }
  }
  return out;
}

// Fill recipes per district TYPE: [type, name, surface, weight]; minimum lot side (m) per type.
const KINDS = {
  park: ['park', 'Mahalle Parkı', 'grass'], pocket: ['park', 'Cep Parkı', 'grass'], pitch: ['park', 'Halı Saha', 'grass'],
  plaza: ['plaza', 'Meydan', 'sidewalk'], market: ['plaza', 'Pazar Yeri', 'sidewalk'],
  lot: ['parking', 'Otopark', 'asphalt'], cemetery: ['garden', 'Mezarlık', 'grass'], garden: ['garden', 'Bahçe', 'grass'],
  truck: ['truck_park', 'Tır Parkı', 'asphalt'], yard: ['container_yard', 'Depolama Sahası', 'asphalt'], scrap: ['scrapyard', 'Hurda Sahası', 'dirt'],
};
const MIX = {
  merkez: [['park', 5], ['lot', 2], ['plaza', 2], ['market', 1], ['pitch', 1]],
  eski_carsi: [['plaza', 3], ['park', 3], ['market', 2], ['cemetery', 2], ['lot', 1]],
  kordon: [['park', 5], ['lot', 2], ['plaza', 1]],
  sanayi: [['truck', 4], ['yard', 1], ['lot', 2], ['scrap', 1], ['garden', 1]],
  liman: [['truck', 3], ['yard', 1]],
  yamaclar: [['garden', 1]],
};
export const FILL_MIN = { merkez: 22, eski_carsi: 18, kordon: 34, sanayi: 32, liman: 32, yamaclar: 0 };

/**
 * Fills the vacant lots of the city with areas (pushed onto `areas`). Returns the number added.
 * ctx: { occ (marked), areas, districtAt, rng, skip(x, z) → true to leave a lot alone }.
 */
export function fillVacant({ occ, areas, districtAt, rng, skip }) {
  const lots = findVacant(occ, (x, z) => (skip && skip(x, z) ? 0 : FILL_MIN[districtAt(x, z).id] || 0));
  let n = 0;
  for (const r of lots) {
    const d = districtAt(r.x, r.z), mix = MIX[d.id];
    if (!mix) continue;
    const small = Math.min(r.w, r.d) < 30;
    let total = 0; for (const [, wgt] of mix) total += wgt;
    let pick = rng.next() * total, key = mix[0][0];
    for (const [k, wgt] of mix) { pick -= wgt; if (pick <= 0) { key = k; break; } }
    if (small && (key === 'pitch' || key === 'market')) key = d.id === 'eski_carsi' ? 'plaza' : 'pocket';
    if (key === 'park' && small) key = 'pocket';
    if (key === 'lot' && Math.min(r.w, r.d) < 20) key = d.id === 'sanayi' ? 'truck' : 'pocket';
    const [type, name, surface] = KINDS[key];
    // shrink by 1 m per side so neighbouring lots read as separate
    areas.push({
      id: `fill_${n}`, type, name: `${name} (${d.name})`, surface, shape: 'rect', reserved: true, fill: true,
      x: round2(r.x), z: round2(r.z), w: r.w - 2, d: r.d - 2, yaw: 0,
    });
    n++;
  }
  return n;
}
